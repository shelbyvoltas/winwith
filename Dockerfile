FROM node:20-alpine

# Create secure non-root user
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

WORKDIR /app

# Set npm network resiliency against slow connection/timeouts
RUN npm config set fetch-retries 5 && \
    npm config set fetch-retry-mintimeout 20000 && \
    npm config set fetch-retry-maxtimeout 120000

# Install production dependencies only (skip heavy hardhat/dev tools)
COPY package*.json ./
RUN npm ci --omit=dev --legacy-peer-deps && npm cache clean --force

# Copy prebuilt frontend, Winvest site, public assets, and backend server
COPY server ./server
COPY public ./public
COPY Winvest ./Winvest
COPY dist ./dist

# Switch to non-root user
USER appuser

EXPOSE 3000

ENV NODE_ENV=production

CMD ["node", "server/server.js"]
