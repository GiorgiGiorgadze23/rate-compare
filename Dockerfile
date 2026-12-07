# Playwright image already contains Chromium and its system libraries.
# Keep the tag equal to the "playwright" version in package.json.
FROM mcr.microsoft.com/playwright:v1.65.2-noble
WORKDIR /app
ENV NODE_ENV=production PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 DATA_DIR=/data PORT=3000
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
VOLUME /data
EXPOSE 3000
CMD ["node", "src/server.js"]
