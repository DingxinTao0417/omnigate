# Omnigate 部署实录

本文记录**实际执行过的命令**，按顺序记录，含遇到的问题和处理。一至八节是
2026-07 首次上线，九节是 2026-11 的加固与调整。

通用部署指南见 [VPS.md](./VPS.md)。两者的区别：VPS.md 讲怎么做和为什么，本文
是可直接复制的命令流水，用于复现或重建。

**密钥不在本文中。** 所有 `openssl rand` 生成的值只存在服务器的 `.env` 里。

## 实际环境

| 项 | 值 |
| --- | --- |
| VPS | RackNerd，阿姆斯特丹 AMS109 |
| IP | 23.94.105.187 |
| 系统 | Ubuntu 24.04 LTS，KVM |
| 配置 | 2 核 / 2.4 GB 内存 / 43 GB 磁盘 |
| 域名 | omnigate.cc（Cloudflare 托管，2026-07-29 起**橙云**代理；首次上线时为灰云） |
| 数据库 | PostgreSQL 15 + Redis 7（容器内，不对外） |
| SSH | 2026-11-05 起仅密钥登录，见第九节 |

## 一、本机：仓库初始化与推送

项目最初是源码包而非 clone，没有 git 历史。

```bash
cd /Users/tao/Desktop/omnigate
git init
git add -A
git commit -m "Initial commit: Omnigate"
git remote add origin https://github.com/DingxinTao0417/omnigate.git
```

推送需要 GitHub 认证，`gh auth login` 是交互式的（选 GitHub.com → HTTPS →
浏览器登录）。完成后让 git 走 gh 取凭据：

```bash
git config --local credential.https://github.com.helper "!/opt/homebrew/bin/gh auth git-credential"
git push -u origin main
```

### 坑：Homebrew 装 Go 卡死

后端一次都没编译验证过，需要本机装 Go。`brew install go` 从 ghcr.io 下载
bottle 卡在 50 MB 不动（连接挂起，4 分钟零字节增长）。改用阿里云镜像：

```bash
kill <curl_pid> <brew_pid>          # 先终止卡住的 brew
curl -L -o go.tar.gz https://mirrors.aliyun.com/golang/go1.26.5.darwin-arm64.tar.gz
tar -C "$HOME/.local" -xzf go.tar.gz
"$HOME/.local/go/bin/go" version    # go1.26.5 darwin/arm64
```

装在 `~/.local/go`，未加入 PATH。要日常使用，往 `~/.zshrc` 加：

```bash
export PATH="$HOME/.local/go/bin:$PATH"
export GOPROXY=https://goproxy.cn,direct
```

编译验证（`go mod download` 走国内代理，否则很慢）：

```bash
cd /Users/tao/Desktop/omnigate
export GOPROXY=https://goproxy.cn,direct GOSUMDB=sum.golang.google.cn
go mod download
go build ./...                      # exit 0
```

## 二、Cloudflare DNS

面板操作，无命令。给 `omnigate.cc` 加两条 A 记录：

| Type | Name | 值 | Proxy |
| --- | --- | --- | --- |
| A | `@` | 23.94.105.187 | **DNS only（灰云）** |
| A | `www` | 23.94.105.187 | **DNS only（灰云）** |

灰云是刻意选择：Cloudflare 免费版代理单请求 100 秒上限，会截断大模型长回答的
流式输出；且橙云会让 Let's Encrypt 的 HTTP-01 校验拿到 CF 的 IP 导致发证失败。

> 2026-07-29 起已改为橙云，切换原因未记录。上面两条顾虑实际都没有发生：
> 2026-09-23 的证书续期在橙云下经 HTTP-01 成功；Caddy 日志里经 Cloudflare 进来、
> 耗时超过 110 秒的 `/v1` 请求有 66 条，其中 60 条返回 200、23 条传输超过 1 MB，
> 都没有在 100 秒被切断。橙云真正带来的问题是后端拿不到客户端 IP，见第九节。

本机验证解析生效：

```bash
dig +short omnigate.cc              # 23.94.105.187
```

## 三、服务器：SSH 与系统准备

重装系统后 host key 变了，SSH 会报 `REMOTE HOST IDENTIFICATION HAS CHANGED`。
确认是自己重装导致的之后清掉旧记录：

```bash
ssh-keygen -R 23.94.105.187
ssh root@23.94.105.187
```

以下均在服务器上执行（root）：

```bash
apt update && apt upgrade -y
apt install -y ca-certificates curl gnupg git ufw fail2ban
```

Docker 官方源（Ubuntu 仓库的 docker.io 偏旧）：

```bash
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
  | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
chmod a+r /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" \
  > /etc/apt/sources.list.d/docker.list
apt update
apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
docker --version && docker compose version
```

实测得到 Docker 29.6.2 / Compose v5.3.1。

防火墙。`allow OpenSSH` 必须在 `enable` 之前，否则会把自己关在门外：

```bash
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp \
  && ufw --force enable && ufw status
```

数据库和 Redis 不需要开端口 —— compose 里它们没有 `ports:`，只在内部网络可达。

## 四、服务器：拉代码与配置

```bash
mkdir -p /opt && cd /opt
git clone https://github.com/DingxinTao0417/omnigate.git
cd omnigate
```

仓库是 private，会要求认证。用户名 `DingxinTao0417`，**密码填 Personal Access
Token**（GitHub 不再支持密码认证），token 在 GitHub → Settings → Developer
settings → Tokens (classic)，勾 `repo` 权限。

> 2026-11 起服务器改用只读 Deploy key 拉取，不再需要 PAT，见第九节。

加 swap。机器原本没有 swap，2.4 GB 内存跑 bun 打包前端有 OOM 风险：

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
free -h
```

生成密钥。自动填充四个随机值，避免手抄出错：

```bash
cd /opt/omnigate
cp .env.prod.example .env
for k in POSTGRES_PASSWORD REDIS_PASSWORD SESSION_SECRET CRYPTO_SECRET; do
  sed -i "s|^$k=.*|$k=$(openssl rand -hex 32)|" .env
done
sed -i 's|^ACME_EMAIL=.*|ACME_EMAIL=2082577455@qq.com|' .env
chmod 600 .env
```

验证时只看键名和长度，不要输出实际内容：

```bash
awk -F= '/^[A-Z]/ {printf "%s = %d chars\n", $1, length($2)}' .env
```

四个密钥应各为 64 chars。

2026-11 核对时，服务器 `.env` 里的 `ACME_EMAIL` 实际是 `taodingxin0417@gmail.com`，
不是上面命令里的 qq 邮箱。

## 五、服务器：构建启动

`nohup` 后台跑 —— 直接跑的话 SSH 一断 BuildKit 会取消构建：

```bash
cd /opt/omnigate
nohup docker compose -f docker-compose.prod.yml up -d --build > build.log 2>&1 &
tail -f build.log                   # Ctrl-C 退出不影响后台构建
```

2 核机器实测约 15 分钟。`RUN go build` 那一步会长时间无输出，是正常的 —— 要编译
40+ 个 provider 适配器，且 `-ldflags "-s -w"` 的链接阶段单线程。想确认没卡死，
另开窗口看 `top -bn1 | head -15`，有 `go`/`compile`/`link` 占 CPU 即正常。

日志出现 `Container caddy Started` 即完成。

## 六、验证

```bash
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs caddy 2>&1 | grep -iE "certificate|error"
curl -sI https://omnigate.cc | head -5
```

首次上线时的实际结果：

- 四个容器 `Up`，其中 omnigate / postgres / redis 为 `healthy`
- `certificate obtained successfully` 两次（omnigate.cc 与 www.omnigate.cc）
- `HTTP/2 200`

Caddy 会警告 `no OCSP stapling` —— Let's Encrypt 自 2025 年起不再提供 OCSP
响应地址，可忽略，不影响证书有效性。

本机侧外部验证：

```bash
curl -s https://omnigate.cc/ | grep -o "<title>[^<]*</title>"      # Omnigate
curl -s https://omnigate.cc/api/status | python3 -m json.tool | head
curl -sI http://omnigate.cc | grep -iE "^HTTP|^location"            # 308 -> https
curl -sI https://www.omnigate.cc | grep -iE "^HTTP|^location"       # 301 -> apex
echo | openssl s_client -connect omnigate.cc:443 -servername omnigate.cc 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates
```

确认内部端口未暴露：

```bash
for p in 5432 6379 3000; do
  timeout 6 bash -c "echo > /dev/tcp/omnigate.cc/$p" 2>/dev/null \
    && echo "!! $p 可访问" || echo "ok $p 不可达"
done
```

## 七、初始化后的后台设置

浏览器打开 `https://omnigate.cc` 走向导，创建管理员账号。之后：

- **登录注册 → 注册已启用**：关闭。公网站点开着自助注册会被白嫖额度。
- **站点与品牌 → 系统信息 → 服务器地址**：改为 `https://omnigate.cc`
  （默认仍是 `http://localhost:3000`，影响支付回调和邮件链接）。
- **首页内容**：留空才会显示自带落地页。此字段一旦有值就完全替换掉
  Hero/Stats/Features 那套组件（见 `web/src/features/home/index.tsx:94`）。

单渠道部署额外注意（只配了一个上游代理商 key 时）：

- 渠道的**自动禁用**（`auto_ban`）建议关闭。单渠道被禁用会导致全站所有模型立即
  不可用，直到人工恢复（`controller/relay.go:293`）。
- 开启**成功后重新启用**，被误禁后可自动恢复。
- 项目**没有渠道级并发限制**，只能用「速率限制」板块的用户级配额保护上游。注意
  它按用户账号计数，多账号不互相限制。

## 八、数据库备份

`bin/backup-db.sh` 导出 gzip 压缩的 dump 到 `/opt/omnigate/backups/`，保留
14 天。先手动跑一次：

```bash
cd /opt/omnigate && ./bin/backup-db.sh
```

**验证备份可用** —— 没验证过的备份等于没有备份：

```bash
gunzip -c /opt/omnigate/backups/omnigate-*.sql.gz | grep -c "CREATE TABLE"
```

首次上线时返回 34（表数量），文件 23 KB。

加 cron，每天 4:17（避开整点，此时负载低）：

```bash
mkdir -p /opt/omnigate/logs
crontab -l 2>/dev/null | { cat; echo "17 4 * * * /opt/omnigate/bin/backup-db.sh >> /opt/omnigate/logs/backup.log 2>&1"; } | crontab -
```

cron 的 PATH 比登录 shell 窄，脚本依赖 `docker compose`，所以要模拟 cron 环境
验一次，否则可能第二天才发现没跑：

```bash
env -i PATH=/usr/bin:/bin /opt/omnigate/bin/backup-db.sh
```

恢复：

```bash
gunzip -c backups/omnigate-20260725-230354.sql.gz \
  | docker compose -f docker-compose.prod.yml exec -T postgres psql -U omnigate -d omnigate
```

dump 用 `--clean --if-exists` 生成，会先删除同名对象再重建，可直接覆盖恢复。

## 九、2026-11 加固与调整

2026-11-04 巡检发现的问题，11-05 处理：

- 橙云下后端拿到的客户端 IP 全是 Cloudflare 节点，按 IP 限流、Turnstile 的
  `remoteip`、审计日志都失真。
- SSH 开着 root 密码登录，24 小时内有 1576 次爆破失败。
- root 密码、GitHub PAT 和 `.env` 里的密钥曾以明文截图的形式泄露。

另记一条：2026-10-20 17:43（UTC）虚拟化层发出电源键信号，系统正常关机，12 分钟
后开机，并换到了 10-14 自动更新装好的内核。容器全部自动恢复，不是系统内部触发的。

### 1. Caddy 信任 Cloudflare（提交 7a0b8d8）

`Caddyfile` 全局 `servers` 里用 `trusted_proxies static` 列出 Cloudflare 网段，
设 `client_ip_headers Cf-Connecting-Ip`；`reverse_proxy` 里加
`header_up X-Forwarded-For {client_ip}`。后一条不能省：Caddy 默认会把节点 IP
追加到 `X-Forwarded-For` 末尾，而 gin 的 `TRUSTED_PROXIES` 只覆盖 compose 网络，
会把节点 IP 当成客户端。

上线前先在容器里校验：

```bash
docker exec -i caddy sh -c 'cat > /tmp/Caddyfile.new' < Caddyfile
docker exec caddy caddy validate --config /tmp/Caddyfile.new --adapter caddyfile
```

验证：带一个标记发请求，对比 Caddy 解析出的 IP 和后端 GIN 日志记录的 IP。

```bash
curl -s -o /dev/null "https://omnigate.cc/api/status?probe=ipcheck1"          # 本机
docker exec caddy grep ipcheck1 /data/access.log \
  | grep -oE '"(remote_ip|client_ip)":"[^"]*"'                                 # 服务器
docker logs omnigate --since 5m 2>&1 | grep ipcheck1                          # 第 6 列
```

实测结果：`remote_ip` 是 Cloudflare 节点，`client_ip` 和后端记录的都是真实
IP。直连源站（`curl --resolve omnigate.cc:443:23.94.105.187`）时伪造的
`Cf-Connecting-Ip` 和 `X-Forwarded-For` 会被忽略，记录的是真实对端地址。

网段是写死的。Cloudflare 公布的网段有变化时，用
`curl https://www.cloudflare.com/ips-v4 https://www.cloudflare.com/ips-v6`
更新那一行，再按第 5 小节的流程上线。

### 2. SSH 仅密钥登录

本机（Windows）生成专用密钥，用 `ssh-copy-id` 装到服务器，root 密码只在这一步
输入一次：

```bash
ssh-keygen -t ed25519 -N "" -C "claude-status" -f ~/.ssh/omnigate_ed25519
ssh-copy-id -i ~/.ssh/omnigate_ed25519.pub root@23.94.105.187
```

服务器上先挂一个 5 分钟后自动回滚的定时器，再关闭密码登录：

```bash
systemd-run --unit=omnigate-ssh-rollback --on-active=300 \
  /bin/sh -c 'rm -f /etc/ssh/sshd_config.d/00-omnigate-hardening.conf; systemctl reload ssh'
cat > /etc/ssh/sshd_config.d/00-omnigate-hardening.conf <<'CFG'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
CFG
chmod 600 /etc/ssh/sshd_config.d/00-omnigate-hardening.conf
sshd -t && systemctl reload ssh
```

文件名用 `00-` 开头，是因为 `50-cloud-init.conf` 里写了
`PasswordAuthentication yes`，而 sshd 对同一选项只认最先读到的值。

本机另开连接验证，通过后再取消回滚：

```bash
ssh -i ~/.ssh/omnigate_ed25519 -o BatchMode=yes root@23.94.105.187 true   # 成功
ssh -o PubkeyAuthentication=no -o BatchMode=yes root@23.94.105.187 true   # Permission denied (publickey).
ssh -i ~/.ssh/omnigate_ed25519 root@23.94.105.187 systemctl stop omnigate-ssh-rollback.timer
```

root 的 `authorized_keys` 里目前只有这一把 `claude-status`。其他设备要登录，得先
加上自己的公钥；密钥全丢了，只能走 RackNerd 控制台的 VNC，用 root 密码登录。

### 3. 轮换 SESSION_SECRET 和 CRYPTO_SECRET

```bash
cd /opt/omnigate
for k in SESSION_SECRET CRYPTO_SECRET; do
  sed -i "s|^$k=.*|$k=$(openssl rand -hex 32)|" .env
done
docker compose -f docker-compose.prod.yml up -d --no-deps omnigate
```

影响：

- 所有用户的登录态失效，需要重新登录。
- 用户的 API 令牌（`sk-`）存在数据库里，不受影响。
- `CRYPTO_SECRET` 只用来给 Redis 缓存的键名做 HMAC，换掉后旧缓存只是查不中。

PG 和 Redis 的密码没有轮换：两个端口都不对外。真要换 PG 的密码，除了改 `.env`
还得进容器 `ALTER USER`。

### 4. 只读 Deploy key

服务器上生成密钥，私钥不离开服务器：

```bash
ssh-keygen -t ed25519 -N "" -C "omnigate-deploy@racknerd-ams" -f /root/.ssh/omnigate_deploy
cat /root/.ssh/omnigate_deploy.pub
```

本机把公钥加到仓库，加的时候不给写权限；同时取 GitHub 公布的主机指纹：

```bash
gh repo deploy-key add omnigate_deploy.pub --repo DingxinTao0417/omnigate \
  --title "racknerd-ams prod (read-only)"
gh api meta --jq .ssh_key_fingerprints.SHA256_ED25519
```

服务器上的扫描结果和上面的指纹一致，才写入 known_hosts，然后改远端：

```bash
ssh-keyscan -t ed25519 github.com > /tmp/gh_hostkey && ssh-keygen -lf /tmp/gh_hostkey
cat /tmp/gh_hostkey >> /root/.ssh/known_hosts
cd /opt/omnigate
git config core.sshCommand "ssh -i /root/.ssh/omnigate_deploy -o IdentitiesOnly=yes"
git remote set-url origin git@github.com:DingxinTao0417/omnigate.git
git ls-remote origin refs/heads/main                       # 可读
git push --dry-run origin HEAD:refs/heads/write-test       # 应报 marked as read only
```

`core.sshCommand` 只对这个仓库生效，不影响 root 用户的其他 SSH 连接。

### 5. 更新代码，以及 Caddyfile 的挂载问题

```bash
cd /opt/omnigate
git pull --ff-only
docker compose -f docker-compose.prod.yml up -d --build    # 代码有改动时
docker compose -f docker-compose.prod.yml restart caddy    # Caddyfile 有改动时
```

`Caddyfile` 是以单个文件 bind mount 进容器的，容器绑定的是文件的 inode。
`git pull` 和 `git checkout` 改写文件时会换成新的 inode，容器读的还是旧文件，
所以光 `caddy reload` 不生效，必须重启容器。2026-11-05 实测：pull 之后宿主机文件
的 inode 是 527272，容器里还是 531172，restart 之后两边才一致。原地写入
（`cat > Caddyfile`）不会换 inode，这种情况 reload 就够了。

## 待办

- 备份只在本机，防误删和逻辑损坏，**防不了整机故障**。异地副本可从本机
  `scp root@23.94.105.187:/opt/omnigate/backups/*.sql.gz ~/omnigate-backups/`，
  或用 rclone 同步到对象存储。
- AGPL-3.0 要求对外提供服务时向使用者提供源码。仓库当前为 private，正式开放前
  需确定履行方式（转 public、站内放源码入口，或联系上游取得商业授权）。
- root 密码还是泄露的那个旧值。SSH 已经不接受密码，但 VNC 控制台还认它。用密钥
  登录后执行 `passwd` 修改。
- 吊销泄露的 GitHub PAT。服务器已经不依赖它。
- 给自己的其他设备加 SSH 公钥，或者备份 Windows 上的 `~/.ssh/omnigate_ed25519`。
- 非流式请求如果 100 秒内源站一个字节都没返回，可能被 Cloudflare 返回 524，
  未实测。
- 2026-08 到 09 月有一批 `/v1` 请求恰好在约 302 秒结束，原因未查。不是
  Cloudflare 的 100 秒限制；compose 里设的是 `STREAMING_TIMEOUT=600`。
- 构建缓存约 14 GB 可回收（`docker builder prune`），代价是下次构建没有缓存。
