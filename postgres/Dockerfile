# PostgreSQL and the extension binaries use the same Debian 13 base and PG major.
FROM postgres:18.7-trixie@sha256:5bf055c7e002b432aea71501b03b09c53097f68e4456a87529efb48637fae579 AS base

FROM base AS extensions
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential ca-certificates curl git bison flex postgresql-server-dev-18="$PG_VERSION" unzip \
    && rm -rf /var/lib/apt/lists/*

# Avoid CPU-specific compiler flags so the built vector extension is portable.
RUN git clone --depth 1 --branch v1.0.0 https://github.com/pgvector/pgvector.git /tmp/vector \
    && test "$(git -C /tmp/vector rev-parse HEAD)" = 5ffa949c3f286ec8fe3b37ec4c17dd24d2522afc \
    && make -C /tmp/vector -j"$(nproc)" OPTFLAGS="" \
    && make -C /tmp/vector install DESTDIR=/output

# Build from the Apache Software Foundation's stable PG18 source release.
RUN curl -fsSLo /tmp/age.tar.gz https://downloads.apache.org/age/PG18/1.8.0/apache-age-1.8.0-src.tar.gz \
    && printf '%s  %s\n' '8103dc6a4daec0441c2bdfe4e456be619d04526efa5c4e1a5148a29d7e6359e5df7d9a1fabbc6a6a08f6229c4d6f8634b7bf3554eca8ffb58550382542279866' /tmp/age.tar.gz \
        | sha512sum -c - \
    && mkdir /tmp/age \
    && tar -xzf /tmp/age.tar.gz --strip-components=1 -C /tmp/age \
    && make -C /tmp/age -j"$(nproc)" \
    && make -C /tmp/age install DESTDIR=/output

# Use the release's PG18 Debian binary with the digest for this architecture.
RUN case "$TARGETARCH" in \
        amd64) sha=63f244a4a4ff356d972137a3c501f9359420d1bc5fdc7e0e2bafd138feaac245 ;; \
        arm64) sha=6b15969f137f59787f9e84892f3cf0782fbc32b932217dd8ed07db3f985b0f96 ;; \
        *) printf 'Unsupported pgvectorscale architecture: %s\n' "$TARGETARCH" >&2; exit 1 ;; \
    esac \
    && curl -fsSLo /tmp/vectorscale.zip "https://github.com/timescale/pgvectorscale/releases/download/0.9.1/pgvectorscale-0.9.1-pg18-$TARGETARCH.zip" \
    && printf '%s  %s\n' "$sha" /tmp/vectorscale.zip | sha256sum -c - \
    && unzip -p /tmp/vectorscale.zip "pgvectorscale-postgresql-18_0.9.1-Linux_$TARGETARCH.deb" > /tmp/vectorscale.deb \
    && dpkg-deb --extract /tmp/vectorscale.deb /output

FROM base
COPY --from=extensions /output/usr/lib/postgresql/18/lib/ /usr/lib/postgresql/18/lib/
COPY --from=extensions /output/usr/share/postgresql/18/extension/ /usr/share/postgresql/18/extension/

# Keep graph DDL in application migrations and preserve the runtime role bootstrap.
COPY --chmod=0644 init.sql /docker-entrypoint-initdb.d/00-extensions.sql
COPY --chmod=0755 01-runtime-role.sh /docker-entrypoint-initdb.d/01-runtime-role.sh
