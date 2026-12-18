FROM node:24-bookworm AS build
WORKDIR /app
ARG IDENTITY_COMMIT=c463205838ca8e5b5eb3998bfe2e0bf5871d52d5
RUN git init auth && cd auth && git fetch --depth=1 https://github.com/DNG0101/auth.git "$IDENTITY_COMMIT" && git checkout --detach FETCH_HEAD && test "$(git rev-parse HEAD)" = "$IDENTITY_COMMIT" && npm ci --ignore-scripts --omit=dev
WORKDIR /app/smart-print
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM node:24-bookworm-slim
ENV NODE_ENV=production BIND_PUBLIC=1 DB=/data/private.sqlite PORT=3100
WORKDIR /app/smart-print
COPY --from=build /app/auth/public /app/auth/public
COPY --from=build /app/auth/node_modules /app/auth/node_modules
COPY --from=build /app/auth/package.json /app/auth/server.js /app/auth/
COPY --from=build /app/smart-print/node_modules ./node_modules
COPY package.json server.js practice-signal.js ./
COPY public ./public
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3100
CMD ["node","server.js"]
