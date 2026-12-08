# oruai as one container: the server with the dashboard built in.
#
#   docker build -t oruai .
#   docker run -p 127.0.0.1:8484:8484 -v oruai-data:/data oruai serve --local
#
# Build with `--build-arg BROWSER=1` to include Chromium for the browser
# tools (about 300 MB more). Tesseract and poppler, for reading scanned
# documents, are included; leave them out with `--build-arg OCR=0`. So is
# ffmpeg, for meeting recordings and videos (`--build-arg MEDIA=0` to leave
# it out). See README.md for keys, models and the code sandbox.

# ---- dashboard ----
FROM docker.io/library/node:22-bookworm-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# ---- binary ----
FROM docker.io/library/rust:1-slim-bookworm AS build
WORKDIR /src
COPY . .
COPY --from=web /web/dist web/dist
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --release --locked -p oruai-cli \
 && cp target/release/oruai /usr/local/bin/oruai

# ---- runtime ----
FROM docker.io/library/debian:bookworm-slim
ARG BROWSER=0
ARG OCR=1
ARG MEDIA=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates tini \
 && if [ "$BROWSER" != "0" ]; then \
      apt-get install -y --no-install-recommends chromium fonts-dejavu-core; \
    fi \
 && if [ "$OCR" != "0" ]; then \
      apt-get install -y --no-install-recommends tesseract-ocr poppler-utils; \
    fi \
 && if [ "$MEDIA" != "0" ]; then \
      apt-get install -y --no-install-recommends ffmpeg; \
    fi \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --home-dir /data --create-home oruai
COPY --from=build /usr/local/bin/oruai /usr/local/bin/oruai
# The command's name before the rename, for existing scripts.
RUN ln -s /usr/local/bin/oruai /usr/local/bin/gai
USER oruai
WORKDIR /data
ENV ORUAI_DATA_DIR=/data \
    ORUAI_BIND=0.0.0.0:8484
VOLUME /data
EXPOSE 8484
ENTRYPOINT ["tini", "--", "oruai"]
CMD ["serve"]
