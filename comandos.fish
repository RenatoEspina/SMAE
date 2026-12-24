#!/usr/bin/env fish

# Arranque local de SMAE (Sistema Multi-Agente de apoyo Estudiantil): vLLM
# genera, Ollama calcula embeddings y los tres agentes JADE de agentes/
# atienden las consultas de los estudiantes.
# Uso:
#   ./comandos.fish vllm [modelo]       # vLLM + embeddings de Ollama
#   ./comandos.fish ollama [modelo]
#   ./comandos.fish embeddings [modelo]
#   ./comandos.fish agentes             # compila e inicia los agentes JADE
#   ./comandos.fish agentes-stop
#   ./comandos.fish agentes-status
#   ./comandos.fish material [--gpu]
#   ./comandos.fish status
#   ./comandos.fish stop
#   ./comandos.fish down

set -g project_dir (dirname (status --current-filename))
cd "$project_dir"; or exit 1

set -g compose_project "smae"
set -g compose_base_file "docker-compose.yml"
set -g ollama_gpu_compose_file "docker-compose.ollama-gpu.yml"
set -g compose_extra_args
set -g min_gpu_free_vram_mib 4096
set -g default_ollama_model "llama3.2:1b-instruct-fp16"
set -g default_darwin_vllm_model "mlx-community/Qwen3.5-9B-MLX-4bit"
# On macOS, vllm-metal sizes weights plus KV cache against Metal's working set
# assuming it runs alone, while native Ollama embeddings share the same unified
# memory. Defaulting utilization to 0.6 leaves headroom for Ollama and macOS.
set -g default_darwin_vllm_gpu_memory_utilization "0.6"
set -g default_darwin_vllm_max_model_len "8192"
set -g default_embedding_model "qwen3-embedding:4b"
set -g is_darwin_os 0
if test (uname 2>/dev/null) = Darwin
    set -g is_darwin_os 1
end

set -g material_gpu_restore_pending 0
set -g material_gpu_restored 0
set -g material_gpu_vllm_was_running 0
set -g material_gpu_ollama_switched 0
set -g material_gpu_started_at 0
set -g material_gpu_load_started_at 0
set -g material_gpu_load_finished_at 0

# Estado local de los agentes (PID y log), ignorado por git.
set -g state_dir "$project_dir/.smae"
set -g agents_pid_file "$state_dir/agentes.pid"
set -g agents_log_file "$state_dir/agentes.log"
set -g agents_start_seconds 180
set -g agents_stop_grace_seconds 15
set -g vllm_pid_file "$state_dir/vllm.pid"
set -g vllm_log_file "$state_dir/vllm.log"
set -g vllm_stop_grace_seconds 15
set -g ollama_pid_file "$state_dir/ollama.pid"
set -g ollama_log_file "$state_dir/ollama.log"
set -g ollama_stop_grace_seconds 15

function is_darwin
    test "$is_darwin_os" = 1
end

function compose
    docker compose -p $compose_project $compose_extra_args $argv
end

function fail
    echo "Error: $argv[1]" >&2
    exit 1
end

function require_command
    command -sq $argv[1]; or fail "No se encontró el comando '$argv[1]'."
end

function docker_ready
    docker info >/dev/null 2>&1; or fail "Docker no está disponible. Ejecuta: sudo systemctl start docker"
end

function require_docker
    require_command docker
    docker_ready
end

function service_running
    set -l service $argv[1]
    set -l container_id (compose ps -q $service 2>/dev/null)

    if test (count $container_id) -eq 0
        return 1
    end

    test (docker inspect --format '{{.State.Running}}' $container_id 2>/dev/null) = true
end

function try_wait_for_url
    set -l service $argv[1]
    set -l url $argv[2]
    set -l max_seconds $argv[3]
    set -l started (date +%s)

    while not curl --connect-timeout 3 --max-time 5 -fsS "$url" >/dev/null 2>&1
        if is_darwin
            set -l pid_file ""
            set -l log_file ""
            if test "$service" = vllm
                set pid_file "$vllm_pid_file"
                set log_file "$vllm_log_file"
            else if test "$service" = ollama
                set pid_file "$ollama_pid_file"
                set log_file "$ollama_log_file"
            end
            if test -n "$pid_file"; and test -f "$pid_file"
                set -l spid (string trim -- (cat "$pid_file" 2>/dev/null))
                if string match -qr '^[0-9]+$' -- "$spid"; and not kill -0 $spid 2>/dev/null
                    rm -f -- "$pid_file"
                    echo
                    test -f "$log_file"; and tail -n 60 "$log_file"
                    echo "Error: $service terminó antes de responder en $url" >&2
                    return 1
                end
            end
        else
            if not service_running $service
                echo
                compose logs --no-color --tail=100 $service
                echo "Error: $service terminó antes de responder en $url" >&2
                return 1
            end
        end

        set -l elapsed (math (date +%s) - $started)

        if test $elapsed -ge $max_seconds
            echo
            if is_darwin
                if test "$service" = vllm; and test -f "$vllm_log_file"
                    tail -n 60 "$vllm_log_file"
                else if test "$service" = ollama; and test -f "$ollama_log_file"
                    tail -n 60 "$ollama_log_file"
                end
            else
                compose logs --no-color --tail=100 $service
            end
            echo "Error: Timeout esperando $service ($max_seconds segundos)." >&2
            return 1
        end

        sleep 1
    end
    return 0
end

function wait_for_url
    try_wait_for_url $argv; or exit 1
end

function try_wait_for_container_healthy
    # Poll Docker's container healthcheck status when one is configured.
    set -l service $argv[1]
    set -l max_seconds $argv[2]
    set -l started (date +%s)

    while true
        set -l container_id (compose ps -q $service 2>/dev/null)
        if test (count $container_id) -eq 0; or not service_running $service
            echo
            compose logs --no-color --tail=100 $service
            echo "Error: $service terminó antes de superar su comprobación de salud." >&2
            return 1
        end

        set -l health (docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}healthy{{end}}' $container_id 2>/dev/null)
        if test "$health" = healthy
            return 0
        end
        if test "$health" = unhealthy
            echo
            compose logs --no-color --tail=100 $service
            echo "Error: $service quedó en estado no saludable (unhealthy)." >&2
            return 1
        end

        if test (math (date +%s) - $started) -ge $max_seconds
            echo
            compose logs --no-color --tail=100 $service
            echo "Error: Timeout esperando la comprobación de salud de $service ($max_seconds segundos)." >&2
            return 1
        end

        sleep 1
    end
end

function stop_service
    compose stop $argv[1] >/dev/null 2>&1
end

function warn_legacy_project
    # Antes de SMAE el proyecto compose se llamaba llm-bridge. Sus contenedores
    # no aparecen en status/stop/down y ocupan los puertos 8000 y 11434.
    set -l legacy (docker ps -q --filter "label=com.docker.compose.project=llm-bridge" 2>/dev/null)
    if test (count $legacy) -gt 0
        echo "Aviso: hay contenedores del proyecto anterior 'llm-bridge' en ejecución." >&2
        echo "Ocupan los puertos de vLLM y Ollama, y este script no los administra." >&2
        echo "Detenlos con: docker compose -p llm-bridge down" >&2
    end
end

function check_ollama_port
    # Detecta si el puerto 11434 ya está ocupado por algo que no sea el contenedor de este proyecto compose.
    set -l our_ollama (docker ps -q --filter "label=com.docker.compose.project=$compose_project" --filter "label=com.docker.compose.service=ollama" 2>/dev/null)
    if test (count $our_ollama) -gt 0
        return 0
    end

    set -l busy 0
    if command -sq ss
        ss -ltn 2>/dev/null | string match -qr ':(11434)\b'
        and set busy 1
    else if command -sq curl
        curl --connect-timeout 1 --max-time 1 -s http://127.0.0.1:11434/ >/dev/null 2>&1
        and set busy 1
    end

    if test $busy -eq 1
        echo "Error: otro Ollama (por ejemplo, el servicio del sistema ollama.service) ocupa el puerto 11434." >&2
        echo "Para continuar, detenlo con 'sudo systemctl stop ollama' o libera el puerto 11434 de otra manera." >&2
        exit 1
    end
end

function env_file_value
    # Lee KEY=valor de .env.local (la última definición gana); falla si no existe.
    set -l key $argv[1]
    set -l env_file "$project_dir/.env.local"
    test -f "$env_file"; or return 1
    set -l lines (string match -r -- "^$key=.*" < "$env_file")
    test (count $lines) -gt 0; or return 1
    set -l value (string replace -r -- "^$key=" "" $lines[-1])
    # `string trim` devuelve 1 si no recortó nada, así que el estado se fija aparte.
    string trim -c "\"'" -- (string trim -- "$value")
    return 0
end

function export_from_env_file
    # Exporta KEY desde .env.local salvo que ya venga definida en el entorno.
    set -l key $argv[1]
    if set -q $key; and test -n "$$key"
        set -gx $key $$key
        return 0
    end
    set -l value (env_file_value $key)
    and test -n "$value"
    and set -gx $key "$value"
end

function persist_llm_model
    set -l model $argv[1]
    set -l env_file "$project_dir/.env.local"
    # Un .env.local enlazado se conserva: se reescribe el archivo apuntado.
    if test -L "$env_file"; and test -e "$env_file"
        set env_file (path resolve -- "$env_file")
    end
    set -l temporary "$env_file.tmp"
    require_command awk

    # .env.local puede contener APP_TOKEN o API keys: el temporal nace privado
    # (umask 077) y después copia el modo del original, así reescribir LLM_MODEL
    # nunca amplía sus permisos. Un archivo nuevo queda con modo 0600.
    set -l previous_umask (umask)
    umask 077
    rm -f -- "$temporary"
    if test -f "$env_file"
        awk -v model="$model" '
            BEGIN { found = 0 }
            /^LLM_MODEL=/ { print "LLM_MODEL=" model; found = 1; next }
            { print }
            END { if (!found) print "LLM_MODEL=" model }
        ' "$env_file" > "$temporary"; or fail "No fue posible preparar la actualización de LLM_MODEL."
        if not chmod --reference="$env_file" -- "$temporary" 2>/dev/null
            set -l mode (stat -f '%Lp' -- "$env_file" 2>/dev/null)
            or fail "No fue posible conservar los permisos de .env.local."
            chmod -- "$mode" "$temporary"; or fail "No fue posible conservar los permisos de .env.local."
        end
    else
        printf 'LLM_MODEL=%s\n' "$model" > "$temporary"; or fail "No fue posible crear .env.local."
    end
    umask $previous_umask

    mv "$temporary" "$env_file"; or fail "No fue posible actualizar .env.local."
end

function ensure_hf_token
    if not set -q HF_TOKEN; or test -z "$HF_TOKEN"
        if set -q LLM_BRIDGE_NONINTERACTIVE; and test "$LLM_BRIDGE_NONINTERACTIVE" = "1"
            # Permite iniciar modelos públicos desde scripts sin esperar stdin.
            set -gx HF_TOKEN ""
        else
            read -P 'HF_TOKEN de Hugging Face: ' -s HF_TOKEN
            echo
        end
    end

    set -gx HF_TOKEN $HF_TOKEN
end

function darwin_ollama_pid
    # Print the SMAE-managed native Ollama PID only if it is alive and matches ollama serve.
    test -f "$ollama_pid_file"; or return 1
    set -l pid (string trim -- (cat "$ollama_pid_file" 2>/dev/null))
    string match -qr '^[0-9]+$' -- "$pid"; or return 1
    kill -0 $pid 2>/dev/null; or return 1
    set -l matching_pids (pgrep -f 'ollama serve' 2>/dev/null)
    contains -- "$pid" $matching_pids; or return 1
    echo $pid
end

function ensure_darwin_ollama_running
    require_command ollama
    require_command curl
    if curl --connect-timeout 2 --max-time 5 -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1
        set -l running_pid (darwin_ollama_pid)
        if test -n "$running_pid"
            echo "Ollama ya está en ejecución en http://127.0.0.1:11434 (PID $running_pid); se reutiliza la instancia activa."
        else
            rm -f -- "$ollama_pid_file"
            echo "Ollama ya está en ejecución en http://127.0.0.1:11434; se reutiliza la instancia existente."
        end
        return 0
    end

    mkdir -p "$state_dir"; or fail "No fue posible crear $state_dir."
    rm -f -- "$ollama_pid_file"
    echo "Iniciando Ollama nativo en segundo plano (log: $ollama_log_file)..."
    nohup ollama serve < /dev/null > "$ollama_log_file" 2>&1 &
    set -l pid $last_pid
    echo $pid > "$ollama_pid_file"
    disown $pid 2>/dev/null

    wait_for_url ollama http://127.0.0.1:11434/api/tags 120
    echo "Ollama está disponible en http://127.0.0.1:11434 (PID $pid)"
end

function darwin_ollama_has_model
    set -l model $argv[1]
    set -l list_lines (ollama list 2>/dev/null)
    or return 1
    test (count $list_lines) -ge 2; or return 1
    set -l with_latest "$model"
    if not string match -q '*:*' -- "$model"
        set with_latest "$model:latest"
    end
    for line in $list_lines[2..-1]
        set -l name (string match -r '^\S+' -- (string trim -- "$line"))
        if test "$name" = "$model"; or test "$name" = "$with_latest"
            return 0
        end
    end
    return 1
end

function darwin_ollama_ensure_model
    set -l model $argv[1]
    set -l label $argv[2]
    if darwin_ollama_has_model "$model"
        echo "Modelo $label ya instalado: $model"
    else
        echo "Descargando modelo $label: $model"
        ollama pull "$model"; or fail "No fue posible descargar el modelo '$model'."
    end
end

function darwin_vllm_pid
    # Print the native vllm-metal PID only if it is alive and matches vllm.
    test -f "$vllm_pid_file"; or return 1
    set -l pid (string trim -- (cat "$vllm_pid_file" 2>/dev/null))
    string match -qr '^[0-9]+$' -- "$pid"; or return 1
    kill -0 $pid 2>/dev/null; or return 1
    set -l matching_pids (pgrep -f 'vllm serve' 2>/dev/null)
    contains -- "$pid" $matching_pids; or return 1
    echo $pid
end

function stop_darwin_vllm
    set -l pid (darwin_vllm_pid)
    if test -z "$pid"
        rm -f -- "$vllm_pid_file"
        echo "vLLM no está en ejecución."
        return 0
    end

    echo "Deteniendo vLLM (PID $pid)..."
    kill -TERM $pid 2>/dev/null
    set -l waited 0
    while kill -0 $pid 2>/dev/null; and test $waited -lt $vllm_stop_grace_seconds
        sleep 1
        set waited (math $waited + 1)
    end
    if kill -0 $pid 2>/dev/null
        echo "vLLM no terminó en $vllm_stop_grace_seconds segundos; se fuerza la detención."
        kill -KILL $pid 2>/dev/null
    end
    rm -f -- "$vllm_pid_file"
    echo "vLLM detenido."
end

function stop_darwin_ollama
    set -l pid (darwin_ollama_pid)
    if test -z "$pid"
        rm -f -- "$ollama_pid_file"
        if command -sq curl; and curl --connect-timeout 2 --max-time 5 -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1
            echo "Ollama sigue en ejecución porque no fue iniciado por SMAE; puedes detenerlo fuera de tmux con 'brew services stop ollama'."
        else
            echo "Ollama no está en ejecución."
        end
        return 0
    end

    echo "Deteniendo Ollama (PID $pid)..."
    kill -TERM $pid 2>/dev/null
    set -l waited 0
    while kill -0 $pid 2>/dev/null; and test $waited -lt $ollama_stop_grace_seconds
        sleep 1
        set waited (math $waited + 1)
    end
    if kill -0 $pid 2>/dev/null
        echo "Ollama no terminó en $ollama_stop_grace_seconds segundos; se fuerza la detención."
        kill -KILL $pid 2>/dev/null
    end
    rm -f -- "$ollama_pid_file"
    echo "Ollama detenido."
end

function prepare_embeddings
    require_docker
    set -l model $argv[1]

    if test -z "$model"
        set model $default_embedding_model
    end

    require_command curl

    echo "Iniciando Ollama para embeddings..."

    compose up -d ollama; or begin
        compose logs --no-color --tail=100 ollama
        fail "No fue posible iniciar Ollama para embeddings."
    end

    wait_for_url ollama http://127.0.0.1:11434/api/tags 120

    if compose exec -T ollama ollama show "$model" >/dev/null 2>&1
        echo "Modelo de embeddings ya instalado: $model"
    else
        echo "Descargando modelo de embeddings: $model"
        compose exec -T ollama ollama pull "$model"; or fail \
            "No fue posible descargar el modelo de embeddings '$model'."
    end

    echo "Ollama listo en http://127.0.0.1:11434; el smoke test se ejecutará sin bloquear el arranque de vLLM."
end

function verify_embeddings
    set -l model $argv[1]

    if test -z "$model"
        set model $default_embedding_model
    end

    set -l embedding_payload "{\"model\":\"$model\",\"input\":\"prueba de embeddings\"}"

    echo "Verificando inferencia de embeddings con $model..."
    curl --connect-timeout 5 --max-time 180 -fsS http://127.0.0.1:11434/api/embed \
        -H "Content-Type: application/json" \
        -d "$embedding_payload" \
        >/dev/null; or begin
        if not is_darwin
            compose logs --no-color --tail=100 ollama
        end
        fail "Ollama está activo, pero no pudo generar embeddings con '$model' dentro de 180 segundos."
    end

    echo "Embeddings disponibles en http://127.0.0.1:11434 usando $model"
end

function start_embeddings
    set -l model $argv[1]
    if is_darwin
        if test -z "$model"
            set model (resolve_embedding_model)
        end
        ensure_darwin_ollama_running
        darwin_ollama_ensure_model "$model" "de embeddings"
        verify_embeddings "$model"
        return 0
    end

    if test -z "$model"
        set model $default_embedding_model
    end

    require_docker
    warn_legacy_project
    check_ollama_port
    prepare_embeddings "$model"
    verify_embeddings "$model"
end

function start_vllm
    if is_darwin
        if not command -sq vllm
            echo "Error: No se encontró el comando 'vllm'." >&2
            echo "Instala vllm-metal con Homebrew:" >&2
            echo "  brew tap vllm-project/vllm-metal https://github.com/vllm-project/vllm-metal" >&2
            echo "  brew install vllm-project/vllm-metal/vllm-metal" >&2
            exit 1
        end

        set -l running (darwin_vllm_pid)
        if test -n "$running"
            fail "vLLM ya está en ejecución (PID $running). Detenlo con: ./comandos.fish stop"
        end

        set -l model "$default_darwin_vllm_model"
        if set -q LLM_MODEL; and test -n "$LLM_MODEL"
            set model "$LLM_MODEL"
        end
        if set -q VLLM_MODEL; and test -n "$VLLM_MODEL"
            set model "$VLLM_MODEL"
        end
        if test (count $argv) -ge 1; and test -n "$argv[1]"
            set model "$argv[1]"
        end

        set -l max_model_len "$default_darwin_vllm_max_model_len"
        if set -q VLLM_MAX_MODEL_LEN; and test -n "$VLLM_MAX_MODEL_LEN"
            set max_model_len "$VLLM_MAX_MODEL_LEN"
        end

        # On macOS, vllm-metal sizes weights plus KV cache against Metal's working set
        # assuming it runs alone, while native Ollama embeddings share unified memory.
        set -l gpu_util "$default_darwin_vllm_gpu_memory_utilization"
        if set -q VLLM_GPU_MEMORY_UTILIZATION; and test -n "$VLLM_GPU_MEMORY_UTILIZATION"
            set gpu_util "$VLLM_GPU_MEMORY_UTILIZATION"
        end

        # SMAE is text-only and vllm-metal marks Qwen3.5 multimodal as experimental;
        # text-only forces the text-only path for every multimodal checkpoint.
        if not set -q VLLM_METAL_MULTIMODAL_MODE; or test -z "$VLLM_METAL_MULTIMODAL_MODE"
            set -gx VLLM_METAL_MULTIMODAL_MODE "text-only"
        end

        ensure_hf_token
        require_command curl

        set -l embedding_model (resolve_embedding_model)
        ensure_darwin_ollama_running
        darwin_ollama_ensure_model "$embedding_model" "de embeddings"

        mkdir -p "$state_dir"; or fail "No fue posible crear $state_dir."
        rm -f -- "$vllm_pid_file"

        echo "Modelo vLLM (vllm-metal): $model"
        echo "Iniciando vLLM en segundo plano (log: $vllm_log_file)..."
        nohup vllm serve "$model" \
            --host 127.0.0.1 \
            --port 8000 \
            --max-model-len "$max_model_len" \
            --gpu-memory-utilization "$gpu_util" \
            --max-num-batched-tokens 2048 \
            --default-chat-template-kwargs '{"enable_thinking":false}' \
            < /dev/null > "$vllm_log_file" 2>&1 &
        set -l pid $last_pid
        disown $pid 2>/dev/null
        echo $pid > "$vllm_pid_file"

        wait_for_url vllm http://127.0.0.1:8000/health 900
        echo "vLLM está disponible en http://127.0.0.1:8000 (PID $pid)"

        persist_llm_model "$model"
        echo "LLM_MODEL sincronizado en .env.local: $model"
        echo "Si la web ya estaba ejecutándose, reiníciala para que relea .env.local."

        verify_embeddings "$embedding_model"
        return 0
    end

    require_docker
    warn_legacy_project
    check_ollama_port
    set -l model "RedHatAI/Qwen3.5-4B-quantized.w4a16"

    if set -q VLLM_MODEL; and test -n "$VLLM_MODEL"
        set model "$VLLM_MODEL"
    end

    if test (count $argv) -ge 1; and test -n "$argv[1]"
        set model "$argv[1]"
    end

    set -gx VLLM_MODEL $model

    ensure_hf_token

    if not set -q VLLM_IMAGE
        set -gx VLLM_IMAGE "vllm/vllm-openai:v0.29.0"
    end

    require_command curl

    # Prepara Ollama primero, pero no bloquea vLLM esperando una inferencia 4B en CPU.
    prepare_embeddings "$default_embedding_model"

    if not docker image inspect "$VLLM_IMAGE" >/dev/null 2>&1
        echo "Descargando $VLLM_IMAGE..."
        compose pull vllm; or fail \
            "No fue posible descargar la imagen de vLLM."
    end

    echo "Modelo vLLM: $model"
    echo "Iniciando vLLM. La primera ejecución puede descargar el modelo..."

    compose up -d vllm; or begin
        compose logs --no-color --tail=100 vllm
        fail "No fue posible iniciar vLLM."
    end

    wait_for_url vllm http://127.0.0.1:8000/health 900
    echo "vLLM está disponible en http://127.0.0.1:8000"

    # El modelo que realmente arrancó pasa a ser también el modelo base persistido
    # del gateway. Esto elimina divergencias VLLM_MODEL/LLM_MODEL entre sesiones.
    persist_llm_model "$model"
    echo "LLM_MODEL sincronizado en .env.local: $model"
    echo "Si la web ya estaba ejecutándose, reiníciala para que relea .env.local."

    # Con vLLM ya iniciado, confirma que Ollama realmente puede servir embeddings.
    verify_embeddings "$default_embedding_model"
    compose ps vllm ollama
end

function start_ollama
    if is_darwin
        fail "En macOS la generación usa vLLM (vllm-metal), no Ollama. Ejecuta: ./comandos.fish vllm"
    end

    require_docker
    warn_legacy_project
    check_ollama_port
    set -l model $argv[1]

    if test -z "$model"
        set model $default_ollama_model
    end

    stop_service vllm
    require_command curl

    echo "Iniciando Ollama..."

    compose up -d ollama; or begin
        compose logs --no-color --tail=100 ollama
        fail "No fue posible iniciar Ollama."
    end

    wait_for_url ollama http://127.0.0.1:11434/api/tags 120

    echo "Descargando/verificando el modelo Ollama: $model"

    compose exec -T ollama ollama pull "$model"; or fail \
        "No fue posible descargar el modelo '$model'."

    echo "Ollama está disponible en http://127.0.0.1:11434"
    echo "Asegúrate de usar LLM_MODEL=$model en .env.local."

    compose ps ollama
end

function agents_health_url
    set -l host 127.0.0.1
    if set -q SMAE_AGENTS_HOST; and test -n "$SMAE_AGENTS_HOST"; and test "$SMAE_AGENTS_HOST" != "0.0.0.0"
        set host "$SMAE_AGENTS_HOST"
    end
    set -l port 8090
    if set -q SMAE_AGENTS_PORT; and test -n "$SMAE_AGENTS_PORT"
        set port "$SMAE_AGENTS_PORT"
    end
    echo "http://$host:$port/health"
end

function setup_darwin_java
    if not is_darwin
        return 0
    end
    if set -q JAVA_HOME; and test -n "$JAVA_HOME"
        return 0
    end
    if command -sq brew
        set -l jdk_prefix (brew --prefix openjdk@25 2>/dev/null)
        if test -n "$jdk_prefix"; and test -d "$jdk_prefix"
            set -gx JAVA_HOME "$jdk_prefix"
            if test -d "$jdk_prefix/bin"
                set -gx PATH "$jdk_prefix/bin" $PATH
            end
        end
    end
end

function agents_pid
    # Imprime el PID de los agentes solo si sigue vivo y es realmente el proceso
    # de agentes/pom.xml: un PID reutilizado por otro programa no cuenta.
    test -f "$agents_pid_file"; or return 1
    set -l pid (string trim -- (cat "$agents_pid_file" 2>/dev/null))
    string match -qr '^[0-9]+$' -- "$pid"; or return 1
    kill -0 $pid 2>/dev/null; or return 1
    if is_darwin
        set -l matching_pids (pgrep -f 'agentes/pom.xml' 2>/dev/null)
        contains -- "$pid" $matching_pids; or return 1
    else if test -r /proc/$pid/cmdline
        string split0 < /proc/$pid/cmdline | string match -q -- '*agentes/pom.xml*'; or return 1
    end
    echo $pid
end

function start_agents
    set -l running (agents_pid)
    if test -n "$running"
        fail "Los agentes ya están en ejecución (PID $running). Detenlos con: ./comandos.fish agentes-stop"
    end

    setup_darwin_java
    require_command java
    require_command mvn
    require_command curl
    test -f agentes/pom.xml; or fail "No existe agentes/pom.xml."

    # Los agentes usan el mismo vLLM y la misma clave que el gestor web.
    export_from_env_file LLM_BASE_URL
    export_from_env_file LLM_MODEL
    if not set -q SMAE_APP_TOKEN; or test -z "$SMAE_APP_TOKEN"
        export_from_env_file APP_TOKEN
        and set -gx SMAE_APP_TOKEN "$APP_TOKEN"
    end
    export_from_env_file SMAE_AGENTS_HOST
    export_from_env_file SMAE_AGENTS_PORT
    export_from_env_file SMAE_MANAGER_URL
    export_from_env_file SMAE_DOMINIO
    export_from_env_file SMAE_CONSULTA_TIMEOUT_MS
    export_from_env_file SMAE_MAX_HISTORIAL
    export_from_env_file SMAE_LLM_MAX_TOKENS_RESPUESTA
    export_from_env_file SMAE_JADE_PORT
    export_from_env_file SMAE_DATA_DIR
    export_from_env_file SMAE_TUTOR_IDENTIFICACION
    export_from_env_file SMAE_DECISION_AHA

    echo "Compilando los agentes JADE..."
    mvn -q -f agentes/pom.xml -DskipTests package; or fail "No fue posible compilar agentes/."

    mkdir -p "$state_dir"; or fail "No fue posible crear $state_dir."
    rm -f -- "$agents_pid_file"
    echo "Iniciando los agentes (log: $agents_log_file)..."
    if is_darwin
        nohup mvn -q -f agentes/pom.xml exec:java < /dev/null > "$agents_log_file" 2>&1 &
    else
        nohup mvn -q -f agentes/pom.xml exec:java > "$agents_log_file" 2>&1 &
    end
    set -l pid $last_pid
    disown $pid 2>/dev/null
    echo $pid > "$agents_pid_file"

    set -l url (agents_health_url)
    set -l started (date +%s)
    while not curl --connect-timeout 2 --max-time 5 -fsS "$url" >/dev/null 2>&1
        if not kill -0 $pid 2>/dev/null
            rm -f -- "$agents_pid_file"
            echo
            tail -n 60 "$agents_log_file"
            fail "Los agentes terminaron antes de responder en $url"
        end
        if test (math (date +%s) - $started) -ge $agents_start_seconds
            echo
            tail -n 60 "$agents_log_file"
            fail "Timeout esperando a los agentes ($agents_start_seconds segundos). Siguen en ejecución con PID $pid."
        end
        sleep 1
    end

    echo "Agentes disponibles en $url (PID $pid)"
end

function stop_agents
    set -l pid (agents_pid)
    if test -z "$pid"
        rm -f -- "$agents_pid_file"
        echo "Los agentes no están en ejecución."
        return 0
    end

    echo "Deteniendo los agentes (PID $pid)..."
    kill -TERM $pid 2>/dev/null
    set -l waited 0
    while kill -0 $pid 2>/dev/null; and test $waited -lt $agents_stop_grace_seconds
        sleep 1
        set waited (math $waited + 1)
    end
    if kill -0 $pid 2>/dev/null
        echo "Los agentes no terminaron en $agents_stop_grace_seconds segundos; se fuerza la detención."
        kill -KILL $pid 2>/dev/null
    end
    rm -f -- "$agents_pid_file"
    echo "Agentes detenidos."
end

function show_agents_status
    set -l pid (agents_pid)
    if test -n "$pid"
        echo "Agentes:   en ejecución (PID $pid)"
    else
        echo "Agentes:   no están en ejecución"
    end

    set -l url (agents_health_url)
    set -l body (curl --connect-timeout 2 --max-time 5 -sS "$url" 2>/dev/null)
    if test (count $body) -gt 0
        echo "Gateway:   $url"
        printf '%s\n' $body
    else
        echo "Gateway:   $url no responde"
        return 1
    end
end

function show_status
    if is_darwin
        echo "Modo macOS (vllm-metal + Ollama nativo para embeddings)"
        set -l vpid (darwin_vllm_pid)
        if test -n "$vpid"
            if command -sq curl; and curl --connect-timeout 2 --max-time 3 -fsS http://127.0.0.1:8000/health >/dev/null 2>&1
                echo "vLLM:       en ejecución (PID $vpid, http://127.0.0.1:8000/health OK)"
            else
                echo "vLLM:       en ejecución (PID $vpid, http://127.0.0.1:8000/health no responde)"
            end
        else if command -sq lsof; and lsof -iTCP:8000 -sTCP:LISTEN -n -P >/dev/null 2>&1
            echo "vLLM:       en ejecución en el puerto 8000"
        else if command -sq curl; and curl --connect-timeout 2 --max-time 3 -fsS http://127.0.0.1:8000/health >/dev/null 2>&1
            echo "vLLM:       en ejecución (http://127.0.0.1:8000/health OK)"
        else
            echo "vLLM:       no está en ejecución"
        end

        set -l opid (darwin_ollama_pid)
        if test -n "$opid"
            if command -sq curl; and curl --connect-timeout 2 --max-time 3 -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1
                echo "Ollama:     en ejecución, administrado por SMAE (PID $opid, http://127.0.0.1:11434/api/tags OK)"
            else
                echo "Ollama:     en ejecución, administrado por SMAE (PID $opid, http://127.0.0.1:11434/api/tags no responde)"
            end
        else if command -sq lsof; and lsof -iTCP:11434 -sTCP:LISTEN -n -P >/dev/null 2>&1
            if command -sq curl; and curl --connect-timeout 2 --max-time 3 -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1
                echo "Ollama:     en ejecución, externo (puerto 11434, http://127.0.0.1:11434/api/tags OK)"
            else
                echo "Ollama:     en ejecución, externo (puerto 11434, http://127.0.0.1:11434/api/tags no responde)"
            end
        else if command -sq curl; and curl --connect-timeout 2 --max-time 3 -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1
            echo "Ollama:     en ejecución, externo (http://127.0.0.1:11434/api/tags OK)"
        else
            echo "Ollama:     no está en ejecución"
        end
        if command -sq ollama
            set -l models (ollama list 2>/dev/null)
            if test (count $models) -gt 0
                echo
                printf '%s\n' $models
            end
        end
        echo
        echo "vLLM:       http://127.0.0.1:8000/health"
        echo "Ollama:     http://127.0.0.1:11434/api/tags"
        echo "Embeddings: http://127.0.0.1:11434/api/embed"
        echo
        show_agents_status
        return 0
    end

    require_docker
    warn_legacy_project
    compose ps

    echo
    echo "vLLM:       http://127.0.0.1:8000/health"
    echo "Ollama:     http://127.0.0.1:11434/api/tags"
    echo "Embeddings: http://127.0.0.1:11434/api/embed"
    echo
    show_agents_status
    return 0
end

function run_material_loader
    require_command node
    export_from_env_file APP_TOKEN
    node scripts/load-course-material.mjs
end

function manager_base_url
    set -l url "http://127.0.0.1:3000"
    if set -q SMAE_MANAGER_URL; and test -n "$SMAE_MANAGER_URL"
        set url "$SMAE_MANAGER_URL"
    end
    set -l trimmed (string replace -r '/+$' '' -- "$url")
    if test -n "$trimmed"
        echo "$trimmed"
    else
        echo "http://127.0.0.1:3000"
    end
end

function check_manager_reachable
    # Probe the manager before touching any container; emit the same Spanish error as the loader.
    require_command curl
    set -l base (manager_base_url)
    if not curl --connect-timeout 3 --max-time 10 -s -o /dev/null "$base/api/config"
        echo "No se pudo conectar con el gestor en $base. Inícialo con npm run dev." >&2
        exit 1
    end
end

function resolve_embedding_model
    if set -q EMBEDDING_MODEL; and test -n "$EMBEDDING_MODEL"
        echo "$EMBEDDING_MODEL"
        return 0
    end
    set -l configured (env_file_value EMBEDDING_MODEL)
    if test -n "$configured"
        echo "$configured"
        return 0
    end
    echo "$default_embedding_model"
end

function query_free_vram_mib
    # Query free VRAM in MiB on GPU 0 via nvidia-smi.
    set -l lines (nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits 2>/dev/null)
    or return 1
    test (count $lines) -gt 0; or return 1
    set -l free_mib (string trim -- "$lines[1]")
    string match -qr '^[0-9]+$' -- "$free_mib"; or return 1
    echo "$free_mib"
end

function confirm_ollama_gpu
    # Verify via `ollama ps` that the warm-up embed actually loaded the model on the GPU.
    set -l model $argv[1]
    set -l ps_lines (compose exec -T ollama ollama ps 2>/dev/null)
    if test $status -ne 0; or test (count $ps_lines) -lt 2
        fail "No fue posible comprobar en qué procesador se cargó '$model' mediante 'ollama ps'."
    end

    set -l model_base (string split -m 1 ':' -- "$model")[1]
    set -l matched_row ""
    for line in $ps_lines[2..-1]
        set -l trimmed (string trim -- "$line")
        if string match -q -- "$model*" "$trimmed"
            set matched_row "$trimmed"
            break
        else if string match -q -- "$model_base*" "$trimmed"
            set matched_row "$trimmed"
            break
        end
    end

    if test -z "$matched_row"
        printf '%s\n' $ps_lines >&2
        fail "Ollama no muestra el modelo '$model' cargado después de la verificación de embeddings."
    end

    if not string match -qr '[0-9]+%\s*(CPU/)?GPU\b' -- "$matched_row"
        printf '%s\n' $ps_lines >&2
        fail "Ollama cargó '$model' en CPU en lugar de GPU ($matched_row). Se cancela la carga para no ejecutarla en CPU."
    end

    echo "Confirmado: Ollama ejecuta '$model' en GPU ($matched_row)."
end

function restore_material_gpu
    # Idempotent cleanup: recreate Ollama back on CPU, restart the existing vLLM
    # container if it was running before, and print the elapsed load duration.
    if test "$material_gpu_restore_pending" != 1; or test "$material_gpu_restored" = 1
        return 0
    end
    set -g material_gpu_restored 1

    set -l restore_failed 0
    set -g compose_extra_args -f $compose_base_file

    if test "$material_gpu_ollama_switched" = 1
        echo "Restaurando Ollama a modo CPU..."
        if compose up -d --force-recreate ollama
            if not try_wait_for_url ollama http://127.0.0.1:11434/api/tags 120
                set restore_failed 1
            else if not try_wait_for_container_healthy ollama 120
                set restore_failed 1
            else
                echo "Ollama restaurado en modo CPU en http://127.0.0.1:11434."
            end
        else
            compose logs --no-color --tail=100 ollama >&2
            echo "Error: No fue posible recrear Ollama en modo CPU." >&2
            set restore_failed 1
        end
    end

    if test "$material_gpu_vllm_was_running" = 1
        # Start the original stopped vLLM container without recreating it so its
        # existing environment (including HF_TOKEN) is preserved.
        echo "Reiniciando el contenedor existente de vLLM y esperando su disponibilidad..."
        if compose start vllm
            if not try_wait_for_url vllm http://127.0.0.1:8000/health 900
                set restore_failed 1
            else if not try_wait_for_container_healthy vllm 60
                set restore_failed 1
            else
                echo "vLLM está disponible nuevamente en http://127.0.0.1:8000."
            end
        else
            compose logs --no-color --tail=100 vllm >&2
            echo "Error: No fue posible iniciar nuevamente el contenedor de vLLM." >&2
            set restore_failed 1
        end
    end

    set -g compose_extra_args

    set -l now (date +%s)
    set -l total_seconds 0
    if test "$material_gpu_started_at" -gt 0
        set total_seconds (math $now - $material_gpu_started_at)
    end
    if test "$material_gpu_load_started_at" -gt 0
        set -l load_end $material_gpu_load_finished_at
        if test "$load_end" -le 0
            set load_end $now
        end
        set -l load_seconds (math $load_end - $material_gpu_load_started_at)
        echo "Tiempo de carga del material: "$load_seconds" s (tiempo total con cambio y restauración: "$total_seconds" s)."
    else
        echo "Tiempo transcurrido antes de cancelar la carga: "$total_seconds" s."
    end

    return $restore_failed
end

function register_material_gpu_restore
    # Register signal and exit traps only when `--gpu` starts mutating container state.
    set -g material_gpu_restore_pending 1
    set -g material_gpu_started_at (date +%s)

    function on_material_gpu_signal --on-signal INT --on-signal TERM --on-signal HUP
        if test "$material_gpu_restored" = 1
            echo "Restauración en curso; espera a que termine..." >&2
            return 0
        end
        echo >&2
        echo "Interrupción recibida; restaurando Ollama y vLLM a su estado anterior..." >&2
        restore_material_gpu
        exit 130
    end

    function on_material_gpu_exit --on-event fish_exit
        if test "$material_gpu_restore_pending" = 1; and test "$material_gpu_restored" != 1
            restore_material_gpu
        end
    end
end

function load_material_gpu
    # 1. Verify the manager is reachable before touching any container.
    check_manager_reachable

    require_command node
    require_docker
    require_command nvidia-smi
    warn_legacy_project
    check_ollama_port
    test -f "$project_dir/$compose_base_file"; or fail "No existe $compose_base_file."
    test -f "$project_dir/$ollama_gpu_compose_file"; or fail "No existe $ollama_gpu_compose_file."

    set -l embedding_model (resolve_embedding_model)
    register_material_gpu_restore

    # 2. Record whether vLLM is running and stop it in place (never down or recreate).
    if service_running vllm
        set -g material_gpu_vllm_was_running 1
        echo "Deteniendo temporalmente vLLM para liberar la GPU (el chat no estará disponible durante la carga)..."
        compose stop vllm; or fail "No fue posible detener el contenedor de vLLM."
    end

    # Check free VRAM via nvidia-smi after stopping vLLM (require at least ~4 GB).
    set -l free_vram_mib ""
    for attempt in (seq 1 5)
        set free_vram_mib (query_free_vram_mib)
        or fail "No fue posible consultar la VRAM libre con nvidia-smi."
        if test $free_vram_mib -ge $min_gpu_free_vram_mib
            break
        end
        if test "$material_gpu_vllm_was_running" = 1; and test $attempt -lt 5
            sleep 1
        else
            break
        end
    end

    if test $free_vram_mib -lt $min_gpu_free_vram_mib
        fail "VRAM libre insuficiente en la GPU ($free_vram_mib MiB libres; se requieren al menos $min_gpu_free_vram_mib MiB, ~4 GB). Cierra otros procesos que ocupen la GPU e inténtalo de nuevo."
    end

    echo "VRAM libre detectada: $free_vram_mib MiB. Recreando Ollama con acceso a GPU..."

    # 3. Recreate Ollama with the GPU override, reuse embedding helpers, and verify GPU execution.
    set -g material_gpu_ollama_switched 1
    set -g compose_extra_args -f $compose_base_file -f $ollama_gpu_compose_file
    prepare_embeddings "$embedding_model"
    try_wait_for_container_healthy ollama 120; or exit 1
    verify_embeddings "$embedding_model"
    confirm_ollama_gpu "$embedding_model"

    # 4. Run the normal course material loader code path.
    echo "Cargando el material del curso con embeddings en GPU..."
    set -g material_gpu_load_started_at (date +%s)
    run_material_loader
    set -l loader_status $status
    set -g material_gpu_load_finished_at (date +%s)

    # 5. Always restore CPU Ollama and vLLM, then propagate any failure status.
    restore_material_gpu
    set -l restore_status $status

    if test $loader_status -ne 0
        exit $loader_status
    end
    if test $restore_status -ne 0
        exit 1
    end
end

function load_material
    # Sube a /api/admin/documents los PDF de material-curso/<unidad>/ (ver docs/operacion.md, sección 8).
    if test (count $argv) -eq 0
        run_material_loader
        return $status
    end

    if test (count $argv) -eq 1; and test "$argv[1]" = "--gpu"
        if is_darwin
            echo "En macOS el modo --gpu no aplica: Ollama nativo ya usa Metal. Ejecutando la carga normal..."
            run_material_loader
            return $status
        end
        load_material_gpu
        return $status
    end

    fail "Opción desconocida para 'material': $argv. Uso: ./comandos.fish material [--gpu]"
end

function show_help
    if is_darwin
        echo "Uso: ./comandos.fish {vllm|embeddings|agentes|agentes-stop|agentes-status|material|status|stop|down} [argumentos]"
        echo
        echo "Modo macOS (vllm-metal nativo + Ollama nativo para embeddings vía Homebrew):"
        echo "  vllm [modelo]        Inicia o reutiliza Ollama nativo para embeddings y lanza vllm-metal en segundo plano (por defecto $default_darwin_vllm_model, sincroniza LLM_MODEL)."
        echo "  ollama [modelo]      No aplica en macOS para generación; usa './comandos.fish vllm'."
        echo "  embeddings [modelo]  Inicia o reutiliza Ollama nativo en segundo plano, descarga y verifica el modelo de embeddings (por defecto $default_embedding_model)."
        echo "  agentes              Compila e inicia en segundo plano los agentes JADE (usa openjdk@25 de Homebrew si JAVA_HOME no está definida)."
        echo "  agentes-stop         Detiene los agentes."
        echo "  agentes-status       Muestra el PID y el estado del gateway de agentes."
        echo "  material [--gpu]     Carga en el gestor los PDF de material-curso/<unidad>/ y reindexa los que quedaron sin embeddings (requiere npm run dev)."
        echo "                       En macOS --gpu no aplica (Ollama ya usa Metal) y ejecuta la carga normal."
        echo "  status               Muestra el estado de vllm-metal, Ollama nativo (SMAE o externo), sus endpoints y los agentes."
        echo "  stop                 Detiene los agentes, vllm-metal y el proceso de Ollama iniciado por SMAE (respeta un Ollama externo)."
        echo "  down                 Detiene los agentes, vllm-metal y el proceso de Ollama iniciado por SMAE; los modelos descargados se conservan."
        return 0
    end

    echo "Uso: ./comandos.fish {vllm|ollama|embeddings|agentes|agentes-stop|agentes-status|material|status|stop|down} [argumentos]"
    echo
    echo "  vllm [modelo]        Inicia vLLM y los embeddings de Ollama en CPU."
    echo "  ollama [modelo]      Detiene vLLM e inicia Ollama como generador."
    echo "  embeddings [modelo]  Inicia solo los embeddings de Ollama."
    echo "  agentes              Compila e inicia en segundo plano los agentes JADE."
    echo "  agentes-stop         Detiene los agentes."
    echo "  agentes-status       Muestra el PID y el estado del gateway de agentes."
    echo "  material [--gpu]     Carga en el gestor los PDF de material-curso/<unidad>/ y reindexa los que quedaron sin embeddings (requiere npm run dev)."
    echo "                       Con --gpu detiene vLLM temporalmente, calcula los embeddings con Ollama en GPU y restaura los contenedores al terminar."
    echo "  status               Muestra los contenedores, sus endpoints y los agentes."
    echo "  stop                 Detiene vLLM y Ollama."
    echo "  down                 Elimina los contenedores; los modelos descargados se conservan."
end

if test (count $argv) -eq 0
    show_help
    exit 1
end

switch $argv[1]
    case help
        show_help

    case vllm
        start_vllm $argv[2]

    case ollama
        start_ollama $argv[2]

    case embeddings
        start_embeddings $argv[2]

    case agentes
        start_agents

    case agentes-stop
        stop_agents

    case agentes-status
        show_agents_status

    case material
        load_material $argv[2..-1]

    case status
        show_status

    case stop
        if is_darwin
            stop_agents
            stop_darwin_vllm
            stop_darwin_ollama
        else
            require_docker
            compose stop vllm ollama
        end

    case down
        if is_darwin
            stop_agents
            stop_darwin_vllm
            stop_darwin_ollama
            echo "Los modelos descargados se conservan."
        else
            require_docker
            compose down --remove-orphans
        end

    case '*'
        echo "Acción desconocida: $argv[1]" >&2
        echo "Acciones: vllm, ollama, embeddings, agentes, agentes-stop, agentes-status, material, status, stop, down, help"
        exit 1
end
