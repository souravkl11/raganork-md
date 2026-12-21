FROM node:26-alpine
RUN apk add --no-cache \
    git \
    ffmpeg \
    libwebp-tools \
    python3 \
    make \
    g++
WORKDIR /app
ENV TZ=Asia/Kolkata
RUN npm install -g --force yarn pm2
COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile
COPY . .
RUN mkdir -p temp
CMD ["npm", "start"]
