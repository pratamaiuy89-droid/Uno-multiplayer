FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
COPY tools ./tools
RUN npm install --omit=dev
COPY shared ./shared
COPY server ./server
COPY client ./client
ENV NODE_ENV=production PORT=3000 SERVE_CLIENT=0
EXPOSE 3000
USER node
CMD ["node", "server/index.js"]
