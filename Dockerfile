# Build the Rust server
FROM rust:1-slim-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked

# Small runtime image: the server binary plus the web files
FROM debian:bookworm-slim
RUN useradd --system --uid 10001 lich && mkdir -p /data /app && chown lich:lich /data
WORKDIR /app
COPY --from=build /src/target/release/lich /usr/local/bin/lich
COPY index.html app.js account.js gtasks.js notion.js blog.js moments.js styles.css styles-ext.css favicon.svg ./
COPY blog ./blog
ENV PORT=8080 DATA_DIR=/data APP_DIR=/app
VOLUME ["/data"]
EXPOSE 8080
USER lich
CMD ["lich"]
