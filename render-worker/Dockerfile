FROM mcr.microsoft.com/playwright:v1.65.2-noble@sha256:d25b33f3d4d72b7cdc149823ebe8ced8df5d9cd2ceb543cfc92e1bfac071d2e5 AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY frontend/src frontend/src
COPY render-worker/build.mjs render-worker/convert.ts render-worker/
RUN node render-worker/build.mjs

FROM mcr.microsoft.com/playwright:v1.65.2-noble@sha256:d25b33f3d4d72b7cdc149823ebe8ced8df5d9cd2ceb543cfc92e1bfac071d2e5
WORKDIR /opt/render
COPY --from=build /build/node_modules/playwright-core node_modules/playwright-core
COPY --from=build /build/render-worker/dist dist
COPY render-worker/render.cjs .
USER pwuser
ENV HOME=/tmp
ENTRYPOINT ["node", "render.cjs"]
