#!/usr/bin/env fish

# Arranque local de vLLM/Ollama para SMAE (Sistema Multi-Agente de apoyo
# Estudiantil): el gestor web usa vLLM para generar y Ollama para embeddings.
# Uso:
#   ./comandos.fish vllm [modelo]       # vLLM + embeddings de Ollama
#   ./comandos.fish ollama [modelo]
#   ./comandos.fish embeddings [modelo]
#   ./comandos.fish status
#   ./comandos.fish stop
#   ./comandos.fish down

set -g project_dir (dirname (status --current-filename))
cd "$project_dir"; or exit 1

set -g compose_project "smae"
set -g default_ollama_model "llama3.2:1b-instruct-fp16"
set -g default_embedding_model "qwen3-embedding:4b"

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

    prepare_embeddings "$model"
    verify_embeddings "$model"
end

function start_vllm
    require_docker
    set -l model "Qwen/Qwen3.5-0.8B"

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

function show_status
    require_docker
    compose ps

    echo
    echo "vLLM:       http://127.0.0.1:8000/health"
    echo "Ollama:     http://127.0.0.1:11434/api/tags"
    echo "Embeddings: http://127.0.0.1:11434/api/embed"
end

function show_help
    echo "Uso: ./comandos.fish {vllm|ollama|embeddings|status|stop|down} [argumentos]"
    echo
    echo "  vllm [modelo]        Inicia vLLM y los embeddings de Ollama en CPU."
    echo "  ollama [modelo]      Detiene vLLM e inicia Ollama como generador."
    echo "  embeddings [modelo]  Inicia solo los embeddings de Ollama."
    echo "  status               Muestra los contenedores y sus endpoints."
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
        echo "Acciones: vllm, ollama, embeddings, status, stop, down, help"
        exit 1
end
