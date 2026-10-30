FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM dependencies AS verification
RUN npm ci
COPY --chown=node:node . .
USER node
CMD ["node", "scripts/test-local.cjs"]

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=development HOST=0.0.0.0 PORT=8085
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY --chown=node:node . .
RUN install -d -m 0700 -o node -g node /app/private-exports
RUN install -d -m 0700 -o node -g node /app/whatsapp-data
USER node
EXPOSE 8085
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=5 CMD node -e "fetch('http://127.0.0.1:8085/health/ready').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "src/start.js"]
