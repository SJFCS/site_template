FROM ghcr.io/sjfcs/site_template-fonts:latest

# 固定构建工具的全局行为：
# - 关闭 Debian 和 Next.js 的交互提示，使 CI 日志可读且构建可复现。
# - 禁止 puppeteer 自行下载浏览器；PDF 导出统一使用下面固定安装的 Chrome。
# - 容器内 Chrome 使用镜像安装的路径，并由调用方显式设置无沙箱开关。
ENV DEBIAN_FRONTEND=noninteractive \
    NEXT_TELEMETRY_DISABLED=1 \
    PUPPETEER_SKIP_DOWNLOAD=true \
    CHROME_PATH=/usr/bin/google-chrome \
    CHROME_NO_SANDBOX=1

# 基础层同时服务静态站构建、PDF 渲染和 Cloudflare Pages 发布：
# - ca-certificates、curl、git、unzip 用于安全下载、源码操作和归档处理。
# - fontconfig 和系统字体为没有随基础镜像提供的字符提供稳定回退，避免 PDF
#   在不同运行环境中出现缺字或随机替换。
# - 后续 lib* 与 xdg-utils 是 Debian 12 上无头 Chrome、PDF 渲染和打印所需
#   的运行库。只在镜像构建时安装，站点构建阶段不访问 apt。
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    unzip \
    git \
    fontconfig \
    fonts-dejavu-core \
    fonts-liberation \
    fonts-noto-color-emoji \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libc6 \
    libcairo2 \
    libcups2 \
    libdbus-1-3 \
    libdrm2 \
    libgbm1 \
    libgtk-3-0 \
    libnspr4 \
    libnss3 \
    libpango-1.0-0 \
    libx11-6 \
    libx11-xcb1 \
    libxcb1 \
    libxcomposite1 \
    libxdamage1 \
    libxext6 \
    libxfixes3 \
    libxrandr2 \
    xdg-utils \
    && rm -rf /var/lib/apt/lists/*

# Google Chrome 
RUN mkdir -p /etc/apt/keyrings \
    && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub \
       | gpg --dearmor -o /etc/apt/keyrings/google-chrome.gpg \
    && echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" \
       > /etc/apt/sources.list.d/google-chrome.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends google-chrome-stable \
    && rm -rf /var/lib/apt/lists/*

# 字体已由基础镜像复制到该目录，刷新字体缓存并确认字体已注册。
RUN fc-cache -f \
    && fc-list | grep -qi '/usr/local/share/fonts/custom/'

# 通过 corepack 固定 pnpm 版本，避免镜像内 pnpm 与源码仓库锁文件不兼容。
RUN corepack enable \
    && corepack prepare pnpm@12.28.0 --activate

# 镜像中保留固定版本的 Wrangler，便于本地和 CI 诊断 Pages 部署；实际发布
# 命令仍通过 npx 指定工作流中的版本，确保镜像版本和工作流声明一致。
RUN npm install --global wrangler@4.173.1 \
    && wrangler --version

WORKDIR /workspace

# 镜像构建结束时做一次快速自检，把缺失的 Node、pnpm、Chrome 或字体问题
# 提前暴露在镜像构建阶段，而不是等到站点部署时才发现运行环境不完整。
RUN node --version \
    && pnpm --version \
    && google-chrome --version \
    && fc-match "Liberation Serif" \
    && fc-match "Liberation Serif:style=Bold" \
    && fc-list | grep -qi '/usr/local/share/fonts/custom/' \
    && fc-list | grep -qi 'Yuanti SC' \
    && fc-list | grep -qi 'Helvetica'
