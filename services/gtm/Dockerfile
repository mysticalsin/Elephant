# SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
# Provenance: clean-room

FROM rust:1.88-slim-bookworm AS builder
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends pkg-config libssl-dev ca-certificates && rm -rf /var/lib/apt/lists/*
COPY Cargo.toml Cargo.lock deny.toml ./
COPY crates ./crates
COPY bins ./bins
COPY migrations ./migrations
RUN cargo build --release --locked --bin gtm-core

FROM gcr.io/distroless/cc-debian12:nonroot
WORKDIR /app
COPY --from=builder /app/target/release/gtm-core /usr/local/bin/gtm-core
ENV RUST_LOG=info,gtm_http=info,gtm_db=warn
ENV GTM_ENVIRONMENT=production
ENV GTM_LIVE_SEND_ENABLED=false
ENV GTM_BIND_ADDR=0.0.0.0:8080
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/gtm-core"]
CMD ["serve-all"]
