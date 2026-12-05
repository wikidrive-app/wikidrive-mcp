FROM node:22-alpine
WORKDIR /app

COPY package.json ./
COPY bin ./bin
COPY src ./src
COPY skills ./skills
COPY README.md LICENSE ./

ENV NODE_ENV=production
ENTRYPOINT ["node", "bin/wikidrive-mcp.js"]
