# Parent Atlas DSPy repair worker (DSPY-SIDECAR-01). Proposal-only RPC boundary.
# Runs the existing program in python/parent_atlas_dspy_repair.py. It is not the
# :8095 NLP sidecar and does not own retrieval, graph, or canonical evidence.
# Model access: host llama-server on :8090 via host.docker.internal, the same route the
# :8095 sidecar and the LDR override use. No store credentials are passed in.
# Versions match requirements.lock.txt (dspy 3.5.0, gepa 0.1.4, deno 2.9.9); the native lm15 engine is used without LiteLLM.
FROM python:3.13.13-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY requirements.lock.txt /app/requirements.lock.txt
ARG DENO_WHEEL_VERSION=2.9.9
ARG DENO_WHEEL_SHA256=f7ecb463b29d75a766566ef8cb70b1c0ca22985c99e6039fcf1155157eaf3cd1
RUN mkdir -p /tmp/deno-wheel \
 && python -m pip download --only-binary=:all: --no-deps -d /tmp/deno-wheel "deno==${DENO_WHEEL_VERSION}" \
 && echo "${DENO_WHEEL_SHA256}  /tmp/deno-wheel/deno-${DENO_WHEEL_VERSION}-py3-none-manylinux_2_27_x86_64.whl" | sha256sum -c - \
 && python -m pip install --no-deps "/tmp/deno-wheel/deno-${DENO_WHEEL_VERSION}-py3-none-manylinux_2_27_x86_64.whl" \
 && rm -rf /tmp/deno-wheel \
 && python -m pip install -r /app/requirements.lock.txt \
 && python -m pip check

# The repair module is NOT baked into the image: it is bind-mounted read-only at run time from
# python/parent_atlas_dspy_repair.py, so the repo keeps one source file and there is no copy to drift.

RUN useradd --system --uid 10001 --no-create-home worker \
 && mkdir -p /opt/deno_cache \
 && DENO_DIR=/opt/deno_cache python -c "import dspy; i = dspy.PythonInterpreter(); assert str(i('print(40+2)')).strip() == '42'; i.shutdown()" \
 && chmod -R a+rX /opt/deno_cache
USER worker

EXPOSE 8122
ENV DSPY_LM_API_BASE=http://host.docker.internal:8090/v1 \
    DSPY_CACHEDIR=/tmp/dspy_cache \
    DENO_DIR=/opt/deno_cache

CMD ["python", "-I", "/app/parent_atlas_dspy_repair.py", "--host", "0.0.0.0", "--port", "8122", "--allow-all-interfaces"]
