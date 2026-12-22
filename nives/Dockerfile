# Nives — HA Add-on
# The Node.js conversation server, which keeps its memories in SQLite.
# Ubuntu 24.04 base: the bundled Shodh program needs glibc 2.38+

# -------------------------------------------------------------------
# Stage 1: Download the Shodh program for the target architecture
#
# Shodh Memory kept the memories up to 2.12. The server starts it once, to
# copy them to SQLite (memory/shodh-import.ts), and never again. Handing over
# stored facts needs no language model and no ONNX Runtime, so neither is here.
# -------------------------------------------------------------------
FROM ubuntu:24.04 AS shodh

# Every file this image downloads is checked against a pinned SHA-256 before it
# is used: the digest GitHub records for a release asset, or the publisher's own
# .sha256 file. A swapped or tampered download fails the build instead of
# shipping. Changing a version means changing its hash; a build arg that bumps
# the version alone fails on purpose.
ARG SHODH_VERSION=v0.2.0
ARG SHODH_SHA256_X64=abf2e255355c46ef9333342cc4b58234e032bfe8c4cbbdef81c814cdf58182ed
ARG SHODH_SHA256_ARM64=8db8765efdb5fb5ac4b9ef4fc014eac329dcfc343bd426fd6c0f7553893e7665

RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Detect architecture at build time (works with both legacy builder and BuildKit)
RUN ARCH=$(uname -m) \
    && SHODH_ARCH=$(if [ "$ARCH" = "aarch64" ]; then echo "arm64"; else echo "x64"; fi) \
    && SHODH_SHA256=$(if [ "$ARCH" = "aarch64" ]; then echo "${SHODH_SHA256_ARM64}"; else echo "${SHODH_SHA256_X64}"; fi) \
    && curl -fsSL "https://github.com/varun29ankuS/shodh-memory/releases/download/${SHODH_VERSION}/shodh-memory-linux-${SHODH_ARCH}.tar.gz" \
       -o /tmp/shodh.tar.gz \
    && echo "${SHODH_SHA256}  /tmp/shodh.tar.gz" | sha256sum -c - \
    && mkdir -p /tmp/shodh \
    && tar -xzf /tmp/shodh.tar.gz -C /tmp/shodh \
    && cp /tmp/shodh/shodh /usr/local/bin/shodh \
    && chmod +x /usr/local/bin/shodh \
    && rm -rf /tmp/shodh /tmp/shodh.tar.gz

# -------------------------------------------------------------------
# Stage 2: Build the conversation server from vendored source
# -------------------------------------------------------------------
FROM node:24-bookworm-slim AS builder

WORKDIR /build

# Copy vendored server source (no external git clone needed)
# --ignore-scripts: better-sqlite3 13+ ships N-API prebuilds inside the package
# and needs no install script, but npm ci still invokes node-gyp for it
# (WiseLibs/better-sqlite3#1516) and this image carries no Python/toolchain.
# Nothing else in the tree needs an install script; the require() below fails
# the build if a future dependency ever does.
COPY server/src/home-mind-server/package*.json ./
RUN npm ci --ignore-scripts
COPY server/src/home-mind-server/src ./src
COPY server/src/home-mind-server/tsconfig.json ./
RUN npx tsc

# Production dependencies only
RUN rm -rf node_modules && npm ci --omit=dev --ignore-scripts \
    && node -e "require('better-sqlite3')(':memory:').prepare('select 1 as ok').get()"

# -------------------------------------------------------------------
# Stage 3: Runtime — Ubuntu 24.04 + s6-overlay + Node.js
# -------------------------------------------------------------------
FROM ubuntu:24.04

ARG S6_OVERLAY_VERSION=3.2.0.2
# From the s6-overlay release's own .sha256 files (the release predates GitHub
# asset digests).
ARG S6_SHA256_NOARCH=6dbcde158a3e78b9bb141d7bcb5ccb421e563523babbe2c64470e76f4fd02dae
ARG S6_SHA256_X86_64=59289456ab1761e277bd456a95e737c06b03ede99158beb24f12b165a904f478
ARG S6_SHA256_AARCH64=8b22a2eaca4bf0b27a43d36e65c89d2701738f628d1abd0cea5569619f66f785
ARG NODE_MAJOR=24
# NodeSource's repository signing key (fingerprint
# 6F71F525282841EEDAF851B42F59B5F99B1BE0B4, never expires). apt checks every
# package against it; the hash pins the key file itself.
ARG NODESOURCE_KEY_SHA256=b42e0321dabdc24e892115da705cf061167eac12a317f23d329862d0aa0a271d
ARG BASHIO_VERSION=0.16.2
ARG BASHIO_SHA256=d0f0c780c4badd103c00c572b1bf9645520d15a8a8070d6e3d64e35cb9f583aa
# Lowest Node release this image may ship. NodeSource serves the newest
# ${NODE_MAJOR}.x, but CI reuses the cached install layer until its
# instruction changes, so a rebuild alone keeps the old Node (2.8.5 shipped
# 22.23.3, built hours before 22.23.4 fixed CVE-2026-111497). Raising this
# after a Node security release rebuilds the layer, and the build fails if
# the mirror has not caught up yet.
ARG NODE_MIN_VERSION=24.24.0

# Prevent interactive prompts
ENV DEBIAN_FRONTEND=noninteractive

# Install base packages
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    ca-certificates \
    gnupg \
    xz-utils \
    jq \
    openssl \
    procps \
    && rm -rf /var/lib/apt/lists/*

# Install s6-overlay (detect architecture at build time)
RUN ARCH=$(uname -m) \
    && S6_ARCH=$(if [ "$ARCH" = "aarch64" ]; then echo "aarch64"; else echo "x86_64"; fi) \
    && S6_SHA256=$(if [ "$ARCH" = "aarch64" ]; then echo "${S6_SHA256_AARCH64}"; else echo "${S6_SHA256_X86_64}"; fi) \
    && curl -fsSL "https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION}/s6-overlay-noarch.tar.xz" \
       -o /tmp/s6-noarch.tar.xz \
    && curl -fsSL "https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION}/s6-overlay-${S6_ARCH}.tar.xz" \
       -o /tmp/s6-arch.tar.xz \
    && printf '%s  %s\n%s  %s\n' "${S6_SHA256_NOARCH}" /tmp/s6-noarch.tar.xz "${S6_SHA256}" /tmp/s6-arch.tar.xz \
       | sha256sum -c - \
    && tar -C / -Jxpf /tmp/s6-noarch.tar.xz \
    && tar -C / -Jxpf /tmp/s6-arch.tar.xz \
    && rm /tmp/s6-noarch.tar.xz /tmp/s6-arch.tar.xz

# Install Node.js from NodeSource's signed apt repository. These are the steps
# NodeSource's setup_<major>.x script performs, done here directly instead of
# piping a downloaded script into bash.
RUN curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key -o /tmp/nodesource.key \
    && echo "${NODESOURCE_KEY_SHA256}  /tmp/nodesource.key" | sha256sum -c - \
    && gpg --batch --dearmor -o /usr/share/keyrings/nodesource.gpg /tmp/nodesource.key \
    && rm /tmp/nodesource.key \
    && printf 'Types: deb\nURIs: https://deb.nodesource.com/node_%s.x\nSuites: nodistro\nComponents: main\nSigned-By: /usr/share/keyrings/nodesource.gpg\n' \
       "${NODE_MAJOR}" > /etc/apt/sources.list.d/nodesource.sources \
    && printf 'Package: nodejs\nPin: origin deb.nodesource.com\nPin-Priority: 600\n' > /etc/apt/preferences.d/nodejs \
    && apt-get update \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/* \
    && NODE_VERSION=$(node -p process.versions.node) \
    && echo "Node.js ${NODE_VERSION} (minimum ${NODE_MIN_VERSION})" \
    && dpkg --compare-versions "${NODE_VERSION}" ge "${NODE_MIN_VERSION}"

# Install bashio (HA add-on helper library)
RUN curl -fsSL "https://github.com/hassio-addons/bashio/archive/refs/tags/v${BASHIO_VERSION}.tar.gz" -o /tmp/bashio.tar.gz \
    && echo "${BASHIO_SHA256}  /tmp/bashio.tar.gz" | sha256sum -c - \
    && tar -xzf /tmp/bashio.tar.gz \
    && mv "bashio-${BASHIO_VERSION}/lib" /usr/lib/bashio \
    && ln -s /usr/lib/bashio/bashio /usr/bin/bashio \
    && rm -rf "bashio-${BASHIO_VERSION}" /tmp/bashio.tar.gz

# For the one-time move of earlier memories; see stage 1.
COPY --from=shodh /usr/local/bin/shodh /usr/local/bin/shodh

# Copy built server from stage 2
WORKDIR /opt/nives
COPY --from=builder /build/dist ./dist
# The memory page's HTML, script and style; tsc copies only TypeScript.
COPY --from=builder /build/src/page/assets ./dist/page/assets
COPY --from=builder /build/node_modules ./node_modules
COPY --from=builder /build/package.json ./

# Copy s6-overlay service definitions and scripts
COPY nives/rootfs /

# Ensure all scripts are executable
RUN find /etc/s6-overlay -name 'run' -exec chmod +x {} \; \
    && find /etc/s6-overlay -name 'finish' -exec chmod +x {} \; \
    && chmod +x /usr/local/bin/*.sh

# Persistent data volume (memories, conversations, API token)
VOLUME ["/data"]

ENTRYPOINT ["/init"]
