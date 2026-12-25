@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PORT=3000"
set "HOST=127.0.0.1"
set "NODE_EXE=C:\Users\沈懿清\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if not exist "%NODE_EXE%" (
  echo 没有找到 Node 运行时，请阅读 README.md 手动启动。
  pause
  exit /b 1
)
if not exist "data\store.json" (
  echo 首次运行：正在生成 20 个学生账号和管理员账号...
  "%NODE_EXE%" setup.js
)
echo 正在启动课堂版服务...
start "" "http://127.0.0.1:3000/"
"%NODE_EXE%" server.js
