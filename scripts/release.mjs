#!/usr/bin/env node
// @ts-check
/**
 * assists-mcp 发布脚本（纯 Node 内置模块，node>=18，无需第三方依赖）
 *
 * 流程：
 *  1. 交互式选择/输入新版本号，写入 package.json（同步 package-lock.json）
 *  2. 检查 npm 登录状态，未登录则执行 npm login --auth-type=web 调起浏览器
 *  3. 检查该版本是否已发布（已存在则提前失败）
 *  4. npm run docs:sync（三套 docs + assistsx-skills）→ npm run docs:verify
 *  5. npm publish（prepack 会再跑一次 build + docs:verify）
 *
 * 发布失败会把 package.json / package-lock.json 的版本号还原，
 * 避免本地版本号与线上已发布版本不一致。
 *
 * 使用方法:
 *  1. 交互式: node scripts/release.mjs（或 npm run release）
 *  2. 指定版本: node scripts/release.mjs --version 0.8.8
 *  3. 指定升级等级: node scripts/release.mjs --bump patch
 *  4. 演练: node scripts/release.mjs --bump patch --dry-run
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const PKG_REL = "package.json";
const LOCK_REL = "package-lock.json";
const PKG_PATH = path.join(PROJECT_ROOT, PKG_REL);
const LOCK_PATH = path.join(PROJECT_ROOT, LOCK_REL);
const CHANGELOG_PATH = path.join(PROJECT_ROOT, "CHANGELOG.md");

/* ------------------------------------------------------------------ */
/* 版本号读取 / 写入 / 还原                                             */
/* ------------------------------------------------------------------ */

/** 读取 package.json 的版本号，失败返回 null */
function readVersion() {
    try {
        return JSON.parse(fs.readFileSync(PKG_PATH, "utf8")).version ?? null;
    } catch {
        return null;
    }
}

/** 生成升级后的版本号；level 非法时返回原版本号 */
function bumpVersion(name, level) {
    const parts = String(name ?? "")
        .split(".")
        .map((p) => {
            const n = Number.parseInt(p, 10);
            return Number.isNaN(n) || n < 0 ? 0 : n;
        });
    while (parts.length < 3) parts.push(0);
    const [major, minor, patch] = parts;

    switch (level) {
        case "patch":
            return `${major}.${minor}.${patch + 1}`;
        case "minor":
            return `${major}.${minor + 1}.0`;
        case "major":
            return `${major + 1}.0.0`;
        default:
            return String(name ?? "");
    }
}

/**
 * 写入版本号（package.json + package-lock.json 的根版本字段）。
 * package.json 用正则替换以保留原有格式；package-lock.json 由 npm 生成，按 JSON 重写。
 * @returns {{ pkg: string|null, lock: string|null }} 修改前的文件内容，未变化为 null
 */
function setVersion(version) {
    const pkgContent = fs.readFileSync(PKG_PATH, "utf8");
    const pkgNext = pkgContent.replace(/("version"\s*:\s*")([^"]*)(")/, `$1${version}$3`);
    const pkgBackup = pkgNext === pkgContent ? null : pkgContent;

    let lockBackup = null;
    if (fs.existsSync(LOCK_PATH)) {
        const lockContent = fs.readFileSync(LOCK_PATH, "utf8");
        try {
            const lock = JSON.parse(lockContent);
            lock.version = version;
            if (lock.packages?.[""]) lock.packages[""].version = version;
            const next = `${JSON.stringify(lock, null, 2)}\n`;
            if (next !== lockContent) {
                lockBackup = lockContent;
                fs.writeFileSync(LOCK_PATH, next, "utf8");
            }
        } catch (e) {
            console.warn(`⚠️  跳过 ${LOCK_REL} 版本同步: ${/** @type {Error} */ (e).message}`);
        }
    }

    if (pkgBackup) fs.writeFileSync(PKG_PATH, pkgNext, "utf8");
    return { pkg: pkgBackup, lock: lockBackup };
}

/** 还原 package.json / package-lock.json 到修改前内容 */
function restoreVersion(backups) {
    if (backups?.pkg) fs.writeFileSync(PKG_PATH, backups.pkg, "utf8");
    if (backups?.lock) fs.writeFileSync(LOCK_PATH, backups.lock, "utf8");
}

/* ------------------------------------------------------------------ */
/* 交互式选择版本号                                                     */
/* ------------------------------------------------------------------ */

/**
 * 交互式选择版本升级等级或手动输入。
 * @param {string} current 当前版本号
 * @returns {Promise<string|null>} 新版本号；保持不变返回 null
 */
export async function askVersionInteractively(current) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
        const levels = [
            { key: "patch", label: "补丁版", desc: "小修复/微调" },
            { key: "minor", label: "次版本", desc: "新功能(向后兼容)" },
            { key: "major", label: "主版本", desc: "重大变更(可能不兼容)" },
        ];

        console.log(`当前版本: ${current}`);
        console.log("请选择版本升级等级:");
        levels.forEach((level, i) => {
            console.log(
                `  [${i + 1}] ${level.label} (${level.key})  ${level.desc} → ${bumpVersion(current, level.key)}`
            );
        });
        console.log("  [4] 手动输入版本号");
        console.log("  [回车] 保持当前版本");

        const input = (await rl.question("选择 (回车保持不变): ")).trim().toLowerCase();
        if (!input) {
            console.log("ℹ️  版本号保持不变");
            return null;
        }

        if (input === "4" || input === "m") {
            for (let i = 0; i < 3; i++) {
                const manual = (await rl.question("请输入版本号 (x.y.z): ")).trim();
                if (isValidVersion(manual)) return normalizeVersion(manual);
                console.log("⚠️  版本号格式不正确，请按 x.y.z 输入");
            }
            console.log("ℹ️  未获得有效版本号，保持不变");
            return null;
        }

        const num = Number.parseInt(input, 10);
        const level =
            Number.isNaN(num) || num < 1 || num > levels.length
                ? levels.find((l) => l.key === input)
                : levels[num - 1];
        if (!level) {
            console.log("⚠️  无法识别的输入，版本号保持不变");
            return null;
        }
        return bumpVersion(current, level.key);
    } catch {
        // EOF / Ctrl+D
        console.log("\nℹ️  未选择版本号，保持不变");
        return null;
    } finally {
        rl.close();
    }
}

function isValidVersion(value) {
    return /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(value);
}

/** 去掉多余的前导零等，规范为 x.y.z */
function normalizeVersion(value) {
    const [core, ...rest] = value.split("-");
    const nums = core.split(".").map((p) => String(Number.parseInt(p, 10) || 0));
    while (nums.length < 3) nums.push("0");
    return rest.length ? `${nums.join(".")}-${rest.join("-")}` : nums.join(".");
}

/* ------------------------------------------------------------------ */
/* 命令执行 / 环境检查                                                  */
/* ------------------------------------------------------------------ */

const NPM = process.platform === "win32" ? "npm.cmd" : "npm";

/** 同步执行命令（继承 stdio），失败抛错 */
function run(label, args, { allowFailure = false } = {}) {
    console.log(`\n▶  ${label}: ${NPM} ${args.join(" ")}`);
    const result = spawnSync(NPM, args, { cwd: PROJECT_ROOT, stdio: "inherit" });
    if (result.error) throw new Error(`${label} 执行失败: ${result.error.message}`);
    if (result.status !== 0 && !allowFailure) {
        throw new Error(`${label} 失败（退出码 ${result.status}）`);
    }
    return result.status === 0;
}

/** 捕获输出执行命令，返回 { ok, stdout } */
function capture(args) {
    const result = spawnSync(NPM, args, { cwd: PROJECT_ROOT, encoding: "utf8" });
    return {
        ok: result.status === 0,
        stdout: (result.stdout || "").trim(),
        stderr: (result.stderr || "").trim(),
    };
}

/** 当前登录用户；未登录返回 null */
function npmWhoami() {
    const { ok, stdout } = capture(["whoami"]);
    return ok ? stdout : null;
}

/** 确保 npm 已登录：未登录则执行 npm login --auth-type=web（调起浏览器） */
function ensureNpmLogin() {
    const user = npmWhoami();
    if (user) {
        console.log(`✅ npm 已登录: ${user}`);
        return;
    }

    console.log("⚠️  npm 未登录，执行 npm login --auth-type=web（将调起浏览器完成授权）");
    run("npm 登录", ["login", "--auth-type=web"]);

    const after = npmWhoami();
    if (!after) throw new Error("npm 登录未完成（npm whoami 仍失败），请重试");
    console.log(`✅ npm 已登录: ${after}`);
}

/** 该版本是否已在 npm 上发布 */
function isPublished(name, version) {
    const { ok, stdout } = capture(["view", `${name}@${version}`, "version"]);
    return ok && stdout.includes(version);
}

/** 有未提交改动时提示（不阻断） */
function warnDirtyWorkspace() {
    const result = spawnSync("git", ["status", "--porcelain"], {
        cwd: PROJECT_ROOT,
        encoding: "utf8",
    });
    if (result.status !== 0) return; // 非 git 仓库或 git 不可用，忽略
    const lines = (result.stdout || "").trim().split("\n").filter(Boolean);
    if (lines.length === 0) return;
    console.log(`⚠️  工作区有 ${lines.length} 个未提交改动（发布后记得提交）:`);
    for (const line of lines.slice(0, 8)) console.log(`   ${line}`);
    if (lines.length > 8) console.log(`   ... 另有 ${lines.length - 8} 个`);
}

/** 提醒 CHANGELOG 的「待发布」段落是否已有内容 */
function warnPendingChangelog() {
    if (!fs.existsSync(CHANGELOG_PATH)) return;
    const lines = fs.readFileSync(CHANGELOG_PATH, "utf8").split(/\r?\n/);
    const start = lines.findIndex((line) => /^##\s*待发布/.test(line));
    if (start < 0) return;

    let count = 0;
    for (let i = start + 1; i < lines.length; i++) {
        const line = lines[i];
        if (/^##\s/.test(line)) break;
        if (/^\s*[-*]\s+/.test(line)) count += 1;
    }
    if (count > 0) {
        console.log(`⚠️  CHANGELOG 的「待发布」还有 ${count} 条记录，发布后建议改为版本化标题:`);
        console.log(`   ## <版本>（<日期>）· 已发布`);
    }
}

/* ------------------------------------------------------------------ */
/* CLI 参数                                                             */
/* ------------------------------------------------------------------ */

function parseCliArgs() {
    const { values } = parseArgs({
        options: {
            version: { type: "string", short: "v" },
            bump: { type: "string", short: "b" },
            "dry-run": { type: "boolean" },
            "skip-sync": { type: "boolean" },
            "skip-verify": { type: "boolean" },
            "skip-published-check": { type: "boolean" },
            yes: { type: "boolean", short: "y" },
            help: { type: "boolean", short: "h" },
        },
        allowPositionals: false,
        strict: true,
    });
    return values;
}

function usage() {
    console.log(`
assists-mcp 发布工具

用法:
  node scripts/release.mjs [选项]     （或 npm run release）

选项:
  -v, --version <版本>   指定新版本号（如 0.8.8）
  -b, --bump <等级>      按等级升级: patch | minor | major
      --dry-run          npm publish --dry-run（不真正上传）
      --skip-sync        跳过 npm run docs:sync
      --skip-verify      跳过 npm run docs:verify
      --skip-published-check  跳过「版本是否已发布」检查
  -y, --yes              非交互（配合 --version / --bump，默认保持当前版本）
  -h, --help             显示帮助

示例:
  npm run release                         交互式发布
  npm run release -- --bump patch         直接补丁升级（不询问）
  npm run release -- --version 0.8.8      指定版本
  npm run release -- --bump patch --dry-run
`);
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

async function main() {
    const args = parseCliArgs();
    if (args.help) {
        usage();
        process.exit(0);
    }

    const interactive = Boolean(process.stdin.isTTY) && !args.yes;
    const dryRun = Boolean(args["dry-run"]);

    const current = readVersion();
    if (!current) throw new Error("无法读取 package.json 的 version 字段");

    console.log("=".repeat(60));
    console.log("assists-mcp 发布工具");
    console.log("=".repeat(60));
    warnDirtyWorkspace();
    warnPendingChangelog();

    // 步骤1: 确定版本号
    console.log();
    let next = null;
    if (args.version) {
        if (!isValidVersion(args.version)) throw new Error(`版本号格式不正确: ${args.version}`);
        next = normalizeVersion(args.version);
    } else if (args.bump) {
        if (!["patch", "minor", "major"].includes(args.bump)) {
            throw new Error(`--bump 仅支持 patch | minor | major，收到: ${args.bump}`);
        }
        next = bumpVersion(current, args.bump);
    } else if (interactive) {
        next = await askVersionInteractively(current);
    }

    if (!next) {
        next = current;
        console.log(`ℹ️  使用当前版本 ${next}`);
    } else if (next === current) {
        console.log(`ℹ️  版本号未变化: ${current}`);
    } else {
        const [curMajor, curMinor, curPatch] = current.split(".").map(Number);
        const [newMajor, newMinor, newPatch] = next.split(".").map(Number);
        const downgrade =
            newMajor < curMajor ||
            (newMajor === curMajor && newMinor < curMinor) ||
            (newMajor === curMajor && newMinor === curMinor && newPatch < curPatch);
        if (downgrade) {
            console.log(`⚠️  新版本 ${next} 低于当前 ${current}，请确认版本号是否正确`);
            if (interactive) {
                const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
                const answer = (await rl.question("继续？(y/N): ")).trim().toLowerCase();
                rl.close();
                if (answer !== "y" && answer !== "yes") {
                    console.log("ℹ️  已取消");
                    return;
                }
            }
        }
        console.log(`📝 版本号: ${current} → ${next}`);
    }

    // 步骤2: npm 登录检查（未登录会调起浏览器授权）
    console.log();
    ensureNpmLogin();

    // 步骤3: 已发布版本检查（避免白跑一次 docs 同步）
    const pkgName = JSON.parse(fs.readFileSync(PKG_PATH, "utf8")).name;
    if (!args["skip-published-check"]) {
        if (isPublished(pkgName, next)) {
            throw new Error(`${pkgName}@${next} 已发布，请先升级版本号`);
        }
        console.log(`✅ ${pkgName}@${next} 尚未发布`);
    }

    // 步骤4: 写入版本号（失败则还原）
    const backups = next === current ? { pkg: null, lock: null } : setVersion(next);
    if (backups.pkg) console.log(`✅ 已写入 ${PKG_REL}（并同步 ${LOCK_REL}）`);

    try {
        // 步骤5: 同步文档语料 + 校验
        if (!args["skip-sync"]) {
            run("同步文档语料与 skills", ["run", "docs:sync"]);
        }
        if (!args["skip-verify"]) {
            run("校验文档资源", ["run", "docs:verify"]);
        }

        // 步骤6: 发布（prepack 会再跑 build + docs:verify）
        run(
            dryRun ? "npm publish（dry-run）" : "npm publish",
            dryRun ? ["publish", "--dry-run"] : ["publish"]
        );
    } catch (e) {
        if (backups.pkg || backups.lock) {
            restoreVersion(backups);
            console.log(`↩️  发布未完成，已还原版本号到 ${current}`);
        }
        throw e;
    }

    // 演练不真正上传，版本号还原，避免本地与线上不一致
    if (dryRun && (backups.pkg || backups.lock)) {
        restoreVersion(backups);
        console.log(`↩️  演练结束，已还原版本号到 ${current}`);
    }

    // 收尾
    console.log();
    console.log("=".repeat(60));
    console.log(dryRun ? `✅ 演练完成（未真正发布 ${pkgName}@${next}）` : `🎉 发布完成: ${pkgName}@${next}`);
    console.log("=".repeat(60));
    if (!dryRun && backups.pkg) {
        console.log("后续步骤建议：");
        console.log(`  1. 把 CHANGELOG「待发布」改为 ## ${next}（<日期>）· 已发布`);
        console.log(`  2. git add ${PKG_REL} ${LOCK_REL} CHANGELOG.md && git commit -m "发布 ${next}"`);
        console.log(`  3. 服务端镜像: ./build-push-aliyun.sh ${next}`);
    }
}

const invokedDirectly =
    process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (invokedDirectly) {
    main().catch((e) => {
        console.error(`\n❌ ${e?.message ?? e}`);
        process.exit(1);
    });
}
