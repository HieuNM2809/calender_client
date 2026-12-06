FROM node:22-alpine
WORKDIR /app
COPY package.json serve.js index.html app.js account.js gtasks.js notion.js blog.js moments.js styles.css styles-ext.css favicon.svg ./
ENV PORT=8080 DATA_DIR=/data
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]
EXPOSE 8080
USER node
CMD ["node", "serve.js"]
