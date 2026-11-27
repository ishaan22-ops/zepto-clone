FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY services ./services
EXPOSE 8080
CMD ["node", "services/gateway/index.mjs"]
