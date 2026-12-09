FROM node:22-alpine
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./backend/
RUN cd backend && npm install --omit=dev
COPY . .
EXPOSE 3000
CMD ["node", "backend/server.js"]
