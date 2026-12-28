# syntax=docker/dockerfile:1
FROM node:24-alpine

WORKDIR /app

# 先安装依赖（利用 Docker 层缓存）
COPY package.json package-lock.json ./
COPY server/package.json ./server/package.json
COPY web/package.json ./web/package.json
RUN npm ci --no-audit --no-fund

# 拷贝源码并构建前端
COPY . .
RUN npm run build

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0

EXPOSE 3000
VOLUME ["/app/data"]

CMD ["npm", "run", "start"]
