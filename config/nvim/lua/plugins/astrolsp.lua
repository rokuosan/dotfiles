-- TypeScript 7 (Go 実装) は tsserver.js を持たないため、vtsls は同梱の古い TypeScript で動き、
-- 新しい構文 (例: "#/*" の subpath imports) を解決できない。
-- プロジェクトの TypeScript が 7 以上なら `tsc --lsp` を、それ未満なら vtsls を使う。
local ts_root_markers = { { "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lockb", "bun.lock" }, { ".git" } }

local ts7_cache = {} ---@type table<string, boolean>

---@param root string
---@return boolean
local function has_ts7(root)
  if ts7_cache[root] == nil then
    local bin = vim.fs.joinpath(root, "node_modules/.bin/tsc")
    local version = nil
    if vim.fn.executable(bin) == 1 then
      version = vim.version.parse(vim.system({ bin, "--version" }, { text = true }):wait().stdout or "")
    end
    ts7_cache[root] = version ~= nil and version.major >= 7
  end
  return ts7_cache[root]
end

---@param bufnr integer
---@return string
local function ts_root(bufnr) return vim.fs.root(bufnr, ts_root_markers) or vim.fn.getcwd() end

---@type LazySpec
return {
  "AstroNvim/astrolsp",
  ---@type AstroLSPOpts
  opts = {
    servers = { "tsc" },
    config = {
      oxlint = { workspace_required = true },
      eslint = { settings = { format = false } },
      tsc = {
        -- lspconfig 既定の cmd は既定の root_dir が決めた bin を使うため、root_dir と合わせて上書きする
        cmd = function(dispatchers, config)
          local bin = vim.fs.joinpath(config.root_dir, "node_modules/.bin/tsc")
          return vim.lsp.rpc.start({ bin, "--lsp", "--stdio" }, dispatchers)
        end,
        root_dir = function(bufnr, on_dir)
          local root = ts_root(bufnr)
          if has_ts7(root) then on_dir(root) end
        end,
      },
      vtsls = {
        root_dir = function(bufnr, on_dir)
          local root = ts_root(bufnr)
          if not has_ts7(root) then on_dir(root) end
        end,
      },
    },
    features = {
      inlay_hints = false,
    },
    formatting = {
      format_on_save = {
        enabled = true,
      },
    },
  },
}
