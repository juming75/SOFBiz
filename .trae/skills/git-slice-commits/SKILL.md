---
name: git-slice-commits
description: Split a mixed SOFBiz working tree into verified semantic Git slice commits. Use when grouping remaining changes by feature, extracting individual file hunks, or preparing reviewable local commits. Do not use for push, code audit, or unrelated code changes.
---

# Git 语义切片提交

把混杂工作区按可评审、可回滚的语义边界拆成小提交。目标是提交序列清楚、暂存内容可验证、绝不裹挟并行工作或密钥。

## 硬边界

- 用户要求“提交”时只创建本地提交；只有明确要求推送时才 `git push`。
- 禁止 `git add -A`、`git add .`、`git commit -a`；每次暂存必须使用明确路径或经过校验的 hunk 补丁。
- 不删除、不还原、不修改来源不明的未跟踪文件。发现疑似并行会话正在写入的目录或文件时，保留现状并在最终汇报中说明。
- 禁止提交真实密钥、`.carpai/local-secrets/`、临时补丁、临时脚本和本地环境文件；只允许提交配置模板或构建覆盖逻辑。
- 不使用 `--no-verify` 绕过钩子。若钩子失败，先报告真实失败原因并修复，再创建新提交；不得 amend 旧提交，除非用户明确要求。
- 提交信息使用 Conventional Commits，例如 `feat(scope): 中文摘要`、`fix(scope): ...`、`chore(build): ...`、`docs(scope): ...`。

## 标准流程

### 1. 盘点，不立即暂存

在仓库根目录收集事实：

```powershell
git status --porcelain=v1
git --no-pager diff --stat
git --no-pager diff --name-only
git ls-files --others --exclude-standard
git --no-pager log --oneline -5
```

把变更分为：

1. 可独立成切片的整文件组；
2. 同一文件包含多个语义 hunk 的混合文件；
3. 未跟踪新文件；
4. 疑似并行工作、密钥、临时文件或不应提交项。

建立“切片编号 → 提交类型/范围 → 文件路径/hunk → 依赖顺序”的映射。优先按基础设施、契约/错误码、后端、迁移、前端、文档的顺序组织；存在跨切片依赖时，在最终汇报中说明中间提交未必独立可编译。

### 2. 每个切片先核对空暂存区

```powershell
git diff --cached --name-only
```

如果暂存区非空且不属于当前切片，先查清来源；必要时用 `git restore --staged -- <path>` 撤出，不要丢弃工作区改动。

### 3. 整文件切片

使用显式路径，目录添加后必须列出暂存清单复核：

```powershell
git add -- path/to/file1 path/to/file2
git diff --cached --name-only
git diff --cached --check
```

确认暂存文件数、路径和主题一致后再提交。提交正文说明变更内容、验证证据和遗留风险：

```powershell
git commit -m "feat(scope): 中文标题" -m "正文要点；验证命令与结果；未完成项"
```

PowerShell 5 不支持 `&&`。需要条件执行时分开运行，或使用 `if ($LASTEXITCODE -eq 0) { ... }`。

### 4. 混合文件按 hunk 拆分

当一个文件包含多个语义切片时，不要整文件提交。使用本技能自带脚本：

```powershell
node .trae/skills/git-slice-commits/scripts/extract-hunk.cjs `
  --patch "$env:TEMP\example.patch" --list
```

先导出该文件的完整补丁：

```powershell
git diff --output="$env:TEMP\example.patch" -- path/to/mixed-file
```

列出的 `index` 从 0 开始。抽取目标 hunk 并先做缓存区校验：

```powershell
node .trae/skills/git-slice-commits/scripts/extract-hunk.cjs `
  --patch "$env:TEMP\example.patch" --index 1 `
  --out "$env:TEMP\example-hunk-1.patch"
git apply --cached --check "$env:TEMP\example-hunk-1.patch"
git apply --cached "$env:TEMP\example-hunk-1.patch"
git diff --cached --name-only
git diff --cached -- path/to/mixed-file
```

脚本会把单独应用到索引的目标 hunk 的新文件起始行改写为旧起始行，去除被省略 hunk 造成的行偏移。它适用于“该文件此前 hunk 尚未暂存、索引等于 HEAD”的常见切片场景。若 `--check` 失败，重新导出补丁并人工核对 hunk 上下文；禁止强制应用。

同一文件的多个 hunk 可以按语义分别进入不同提交。每次提交后重新 `git diff -- path/to/mixed-file` 确认剩余 hunk 仍在工作区。

### 5. 提交守卫

每个切片提交前必须满足：

- `git diff --cached --name-only` 只包含当前切片预期路径；
- 混合文件的 `git diff --cached -- <file>` 只包含目标 hunk；
- 不包含密钥、临时补丁、临时脚本、无关未跟踪目录；
- `git diff --cached --check` 无空白错误。

可使用正则或路径守卫检查容易误带入的文件，例如确认某个路由、错误码文件或迁移没有混入错误切片。发现误带入时，只撤出暂存：

```powershell
git restore --staged -- <wrong-path>
```

### 6. 提交后核对

每个提交后记录真实哈希与文件数：

```powershell
git --no-pager log --oneline -1
git --no-pager show --name-only --format="" HEAD
git status --porcelain=v1
```

全部切片完成后执行最终核对：

```powershell
git status --porcelain=v1
git status -sb
git --no-pager log --oneline <base>..HEAD
git diff HEAD --stat
git rev-list --count origin/main..HEAD
```

若 `git diff HEAD -- <tracked-path>` 仍有输出，说明还有已跟踪改动未提交或提交后被并行进程修改；必须查看差异，不得想当然认为工作区干净。

### 7. 清理与汇报

- 删除本次生成的临时补丁和临时脚本；使用文件删除工具，不用终端删除用户目录。
- 保留来源不明的未跟踪文件，并在汇报中给出路径、修改时间、判断依据和未提交原因。
- 汇报每个提交的哈希、类型、主题、文件数，以及未推送状态；不得把本地提交说成已推送。
- 若用户要求推送，先说明 pre-push 钩子和所需环境。本仓库通常需要：

```powershell
$env:JAVA_HOME = "D:\programs\JDK"
git push origin main
```

若钩子修改文件或失败，按真实输出处理后创建新提交；不要跳过钩子。

## SOFBiz 注意事项

- Git 输出中的 `LF will be replaced by CRLF` 通常是 Windows 换行警告，不代表提交失败；以退出码和 `git log` 为准。
- 提交信息含中文长正文时，优先使用多个 `-m` 参数，避免 PowerShell heredoc 和 bash 语法。
- `git add medusa` 这类目录添加会递归带入目录下全部未跟踪文件；添加后必须复核暂存清单，发现跨切片文件立即撤出。
- 新实体、迁移、种子、错误码或契约文件要跟随对应后端切片，不要只提交调用方而遗漏契约/迁移/种子。
- 若最终 HEAD 树等于此前已完成测试的工作区状态，可如实说明“按文件/hunk 重组，未在每次提交后重新跑完整构建”；不得声称每个中间提交均独立通过编译。
