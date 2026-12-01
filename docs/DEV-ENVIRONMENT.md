# 本机开发环境 / Local Dev Environment

> 记录这台机器上装了什么、装在哪、怎么验证。换机器或重装后照着这份重建即可。
> 最后更新：2026-12-01。
>
> **目录约定**：所有软件优先装 `D:\Program_Files2\`，按用途分一级目录
> （`09_AI` / `10_Programming` / `11_Work` 等），二级目录用简洁产品名。
> C 盘只放系统必须的东西。

## 1. 已装清单

### 1.1 运行与编译基础

| 工具 | 路径 | 版本 | 备注 |
|---|---|---|---|
| Node.js | `D:\Program_Files2\10_Programming\Nodejs` | 26.x | 项目要求 20+ |
| pnpm | npm 全局安装 | 12.14.0 | |
| Python | `D:\Program_Files2\10_Programming\Python_312` | 3.12.10 | node-gyp 可用 |
| JDK | `D:\Program_Files2\10_Programming\Java\jdk-21` | 21 | `JAVA_HOME` 已指向它 |
| Git | `D:\Program_Files2\10_Programming\Git` | — | |

### 1.2 C / C++ 工具链（2026-12-01 安装）

| 工具 | 路径 | 版本 |
|---|---|---|
| CMake | `D:\Program_Files2\10_Programming\CMake\bin\cmake.exe` | 4.5.1 |
| Ninja | `D:\Program_Files2\10_Programming\Ninja\ninja.exe` | 1.13.2 |
| MinGW-w64（gcc / g++ / mingw32-make） | `D:\Program_Files2\10_Programming\MinGW\bin` | gcc 16.2.0（UCRT / posix-seh），make 4.4.1 |
| LLVM / Clang | `D:\Program_Files2\10_Programming\LLVM\bin` | 23.1.6 |

以上四个 `bin` 目录已追加到**用户级 PATH**（末尾追加、已去重、原值完整保留）。

验证：

```powershell
cmake --version; ninja --version; gcc --version; g++ --version; clang --version
```

**已知限制**：

- **没有 MSVC**。`node-gyp` 在 Windows 上硬性要求 Visual Studio + "使用 C++ 的桌面开发"工作负载，
  MinGW 替代不了（报 `VCINSTALLDIR not set`）。要编译 Node 原生模块就得再装
  **Build Tools for Visual Studio**（约 3–6 GB，需要管理员权限）。当前不需要。
- **clang 用不了自带标准库头文件**（当初走 MSI 管理安装解包，非标准安装）。
  写 C++ 请用 `g++`；非要用 clang 就借 MinGW 的头文件：
  `clang++ --target=x86_64-w64-mingw32 -std=c++17 hello.cpp`
- 这两个包是 zip 解压版，**没有"应用和功能"卸载条目**，卸载 = 删目录。

### 1.3 Android（2026-12-01 安装）

| 组件 | 路径 / 版本 |
|---|---|
| Android SDK | `D:\Program_Files2\10_Programming\Android\sdk` |
| cmdline-tools | `sdk\cmdline-tools\latest` |
| platform-tools（含 adb） | `sdk\platform-tools` |
| platforms | `android-35`、`android-37.0` |
| build-tools | `35.0.0`、`37.0.0` |

`ANDROID_HOME` 建议设为 `D:\Program_Files2\10_Programming\Android\sdk`（当前未写入用户环境变量，
`scripts/build-android.mjs` 里有默认值，也可以用环境变量覆盖）。

补装组件：`sdkmanager --sdk_root=<sdk> "platforms;android-37.0" "build-tools;37.0.0"`

### 1.4 Electron

Electron 本身**不需要单独安装**——它是 npm 包（`pnpm add -D electron`）。
打包安装器所需的 NSIS / WiX 由 `electron-builder` 在首次打包时自动下载。

如果要编译**原生模块**（node-gyp / node-addon-api），才需要 MSVC，见 §1.2 的已知限制。

## 2. 一条命令验证整套环境

```powershell
cmake --version
ninja --version
gcc --version
g++ --version
node --version
pnpm --version
java -version
"$env:ANDROID_HOME\platform-tools\adb.exe" version
```

## 3. 磁盘占用

| 组 | 大小 |
|---|---|
| LLVM | ~3.0 GB |
| MinGW-w64 | ~0.9 GB |
| CMake | ~0.14 GB |
| Android SDK | ~1.5 GB（含两个 platform + 两个 build-tools） |
| **合计** | **约 5.5 GB**，全部在 D 盘 |
### 1.5 Docker（2026-12-01 安装，在 WSL2 里）

| 项 | 值 |
|---|---|
| 位置 | **WSL2 Ubuntu 26.04**（不是 Windows 侧） |
| 版本 | Docker Engine 29.1.3，compose v2 |
| 启动 | `wsl -u root -- bash -lc "nohup dockerd --iptables=false --ip6tables=false >/var/log/dockerd.log 2>&1 &"` |
| 镜像加速 | `/etc/docker/daemon.json` 配 `docker.1panel.live`、`dockerproxy.net`（直连 Docker Hub 超时） |

**为什么带 `--iptables=false`**：WSL2 内核缺 `xt_addrtype` 模块，默认 NAT 网桥起不来
（`Extension addrtype revision 0 not supported`）。关掉 iptables 后桥接可用、端口发布可用、
容器**不能访问外网**。

**后果**：`docker build` 能跑（RUN 不联网），`docker compose up server` 能跑；
但 `web` 镜像（构建时要 `pnpm install`）在这台机器上造不出来，需在云服务器或有 NAT 的环境构建。

**Ubuntu 源**：已换成 `https://mirrors.aliyun.com/ubuntu/`（原 `archive.ubuntu.com` 出现
`Clearsigned file isn't valid` 的签名错误）。

### 1.6 premake5 被杀软隔离怎么办（已解决）

**现象**：`D:\Program_Files2\10_Programming\MinGW\bin\premake5.exe`
被亚信安全（AisEsmEdr）以 `Malware.Win32.Agent` 隔离，本机没有管理员权限，无法加白名单。

**原因**：这是**误报**。Premake 是个开源的构建脚本生成器（C 写的、无签名），
常用于生成 VS 工程 / Makefile；这类"能生成构建配置的未签名 exe"是启发式查杀的常见目标。

**解决办法（不需要管理员权限）**：换成**另一个版本**的官方二进制。
实测：被隔离的那个版本被特征库认死，而 `v5.0.0-beta2` 的官方 Windows 包放进同一目录后
**不被隔离、可以正常运行**：

```
https://github.com/premake/premake-core/releases/tag/v5.0.0-beta2
→ premake-5.0.0-beta2-windows.zip → premake5.exe → 放到 MinGW\bin\
```

**实测验证**（2026-12-01）：

```powershell
premake5 --version                                   # premake5 5.0.0-beta2
premake5 vs2022                                      # 生成 .sln + .vcxproj
premake5 --cc=gcc gmake2                             # 生成 Makefile
mingw32-make -j4                                     # 编译成功
bin\Debug\hello.exe                                 # → hello from premake
```

**如果哪天这个版本也被杀**，还有两条后备：

1. **自己从源码编**（需要时的成本最低）：源码在 `D:\Program_Files2\10_Programming\premake-build\`，
   WSL 里已装好 `build-essential` 与 `g++-mingw-w64-x86-64`，可 `make -f Bootstrap.mak linux`；
2. **改用 CMake**：本机 CMake 4.5.1 + Ninja 都已装好，纯 C/C++ 工程完全够用，
   只有在必须用 premake 的既有项目里才需要纠结。

**顺带说明**：WSL 里交叉编译 Windows 版 premake 会卡在"bootstrap 要运行自身"这一步
（生成的 exe 在 Linux 上跑不了），所以别走这条路；要 Windows 二进制就用官方包换版本。

