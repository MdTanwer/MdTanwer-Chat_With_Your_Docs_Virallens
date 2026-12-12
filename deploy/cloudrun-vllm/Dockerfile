# Cloud Run L4 GPU vLLM image serving Qwen/Qwen3-8B (--enforce-eager)
ARG VLLM_BASE_IMAGE=vllm/vllm-openai:v0.8.5
FROM ${VLLM_BASE_IMAGE}

ENV HF_HOME=/models \
    HF_HUB_ENABLE_HF_TRANSFER=1 \
    VLLM_NO_USAGE_STATS=1

ARG MODEL_ID=Qwen/Qwen3-8B
RUN python3 -c "from huggingface_hub import snapshot_download; snapshot_download('${MODEL_ID}')"

ENV HF_HUB_OFFLINE=1
EXPOSE 8000

ENTRYPOINT ["vllm", "serve", "Qwen/Qwen3-8B"]
CMD ["--host", "0.0.0.0", "--port", "8000", "--enforce-eager", "--max-model-len", "16384", "--gpu-memory-utilization", "0.90"]
