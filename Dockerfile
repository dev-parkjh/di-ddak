FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts/electron-runtime.cjs ./scripts/
RUN ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --no-audit --no-fund
COPY . .
ARG VITE_RELEASE_REPOSITORY
ARG VITE_DOWNLOADS_BASE
ARG VITE_TIER_API_URL
ARG VITE_FIREBASE_CONFIG
RUN npm run build:public

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist-public /srv/site
VOLUME ["/downloads"]
EXPOSE 8080
