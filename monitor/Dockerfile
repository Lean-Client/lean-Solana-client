FROM node:24-bookworm-slim
WORKDIR /srv
COPY web ./web
COPY monitor ./monitor
EXPOSE 8080
CMD ["node", "--max-old-space-size=256", "monitor/server.mjs"]
