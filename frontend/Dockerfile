FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY frontend/index.html frontend/build-hosting.mjs ./frontend/
COPY frontend/src ./frontend/src
COPY frontend/public ./frontend/public
ARG VITE_DYH_API_BASE
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_PUBLISHABLE_KEY
RUN npm run build:hosting

FROM nginx:alpine
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/frontend/dist/ /srv/app/
EXPOSE 8080
