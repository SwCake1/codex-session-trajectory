// MCP clients can discard the entire JSON-RPC reply if a string ends in half a surrogate pair.
export function clip(text: string, limit = 170, suffix = '…') {
  if (text.length <= limit) return text
  const end = /[\uD800-\uDBFF]/.test(text.charAt(limit - 1)) ? limit - 1 : limit
  return text.slice(0, end) + suffix
}
