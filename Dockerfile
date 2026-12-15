# Local trial image for LUMIA (web app + worker). See README "Quick trial with Docker".
FROM node:22-bookworm
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx prisma generate && npx next build
ENV NODE_ENV=production
RUN chmod +x scripts/docker-start.sh
ENTRYPOINT ["scripts/docker-start.sh"]
CMD ["web"]
