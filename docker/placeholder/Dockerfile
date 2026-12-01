# 占位镜像：只为了占用一个镜像名
#
# 不含任何功能代码（9 KB 左右）。真正的镜像在功能稳定后发布：
#   前端 → 仓库根 Dockerfile
#   后端 → server/Dockerfile
FROM scratch

LABEL org.opencontainers.image.title="softlore placeholder" \
      org.opencontainers.image.description="Name reservation only. Real image comes when the project leaves active development." \
      org.opencontainers.image.source="https://github.com/yichangxue/softlore" \
      org.opencontainers.image.licenses="AGPL-3.0"

COPY README.md /README.md
