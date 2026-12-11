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
#   ./comandos.fish status
#   ./comandos.fish stop
#   ./comandos.fish down

set -g project_dir (dirname (status --current-filename))
cd "$project_dir"; or exit 1

set -g compose_project "smae"
set -g default_ollama_model "llama3.2:1b-instruct-fp16"
set -g default_embedding_model "qwen3-embedding:4b"

# Estado local de los agentes (PID y log), ignorado por git.
set -g state_dir "$project_dir/.smae"
set -g agents_pid_file "$state_dir/agentes.pid"
set -g agents_log_file "$state_dir/agentes.log"
set -g agents_start_seconds 180
set -g agents_stop_grace_seconds 15

function compose
    docker compose -p $compose_project $argv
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

function wait_for_url
    set -l service $argv[1]
    set -l url $argv[2]
    set -l max_seconds $argv[3]
    set -l started (date +%s)

    while not curl --connect-timeout 3 --max-time 5 -fsS "$url" >/dev/null 2>&1
        if not service_running $service
            echo
            compose logs --no-color --tail=100 $service
            fail "$service terminó antes de responder en $url"
        end

        set -l elapsed (math (date +%s) - $started)

        if test $elapsed -ge $max_seconds
            echo
            compose logs --no-color --tail=100 $service
            fail "Timeout esperando $service ($max_seconds segundos)."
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
        chmod --reference="$env_file" -- "$temporary"; or fail "No fue posible conservar los permisos de .env.local."
    else
        printf 'LLM_MODEL=%s\n' "$model" > "$temporary"; or fail "No fue posible crear .env.local."
    end
    umask $previous_umask

    mv "$temporary" "$env_file"; or fail "No fue posible actualizar .env.local."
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
        compose logs --no-color --tail=100 ollama
        fail "Ollama está activo, pero no pudo generar embeddings con '$model' dentro de 180 segundos."
    end

    echo "Embeddings disponibles en http://127.0.0.1:11434 usando $model"
end

function start_embeddings
    set -l model $argv[1]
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

function agents_pid
    # Imprime el PID de los agentes solo si sigue vivo y es realmente el proceso
    # de agentes/pom.xml: un PID reutilizado por otro programa no cuenta.
    test -f "$agents_pid_file"; or return 1
    set -l pid (string trim -- (cat "$agents_pid_file" 2>/dev/null))
    string match -qr '^[0-9]+$' -- "$pid"; or return 1
    kill -0 $pid 2>/dev/null; or return 1
    if test -r /proc/$pid/cmdline
        string split0 < /proc/$pid/cmdline | string match -q -- '*agentes/pom.xml*'; or return 1
    end
    echo $pid
end

function start_agents
    set -l running (agents_pid)
    if test -n "$running"
        fail "Los agentes ya están en ejecución (PID $running). Detenlos con: ./comandos.fish agentes-stop"
    end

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

    echo "Compilando los agentes JADE..."
    mvn -q -f agentes/pom.xml -DskipTests package; or fail "No fue posible compilar agentes/."

    mkdir -p "$state_dir"; or fail "No fue posible crear $state_dir."
    rm -f -- "$agents_pid_file"
    echo "Iniciando los agentes (log: $agents_log_file)..."
    nohup mvn -q -f agentes/pom.xml exec:java > "$agents_log_file" 2>&1 &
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

function load_material
    # Sube a /api/admin/documents los PDF de material-curso/<unidad>/ (ver docs/operacion.md, sección 8).
    require_command node
    export_from_env_file APP_TOKEN
    node scripts/load-course-material.mjs
end

function show_help
    echo "Uso: ./comandos.fish {vllm|ollama|embeddings|agentes|agentes-stop|agentes-status|material|status|stop|down} [argumentos]"
    echo
    echo "  vllm [modelo]        Inicia vLLM y los embeddings de Ollama en CPU."
    echo "  ollama [modelo]      Detiene vLLM e inicia Ollama como generador."
    echo "  embeddings [modelo]  Inicia solo los embeddings de Ollama."
    echo "  agentes              Compila e inicia en segundo plano los agentes JADE."
    echo "  agentes-stop         Detiene los agentes."
    echo "  agentes-status       Muestra el PID y el estado del gateway de agentes."
    echo "  material             Carga en el gestor los PDF de material-curso/<unidad>/ y reindexa los que quedaron sin embeddings (requiere npm run dev)."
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
        load_material

    case status
        show_status

    case stop
        require_docker
        compose stop vllm ollama

    case down
        require_docker
        compose down --remove-orphans

    case '*'
        echo "Acción desconocida: $argv[1]" >&2
        echo "Acciones: vllm, ollama, embeddings, agentes, agentes-stop, agentes-status, material, status, stop, down, help"
        exit 1
end
