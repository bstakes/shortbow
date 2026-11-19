// Candidate rows are tab-separated data, never shell expressions.
export function completionScript(shell: "bash" | "zsh"): string {
  if (shell === "bash") return `_shortbow_complete() {
  local id title
  local -a labels=()
  COMPREPLY=()
  while IFS=$'\\t' read -r id title; do
    [[ -n "$id" ]] || continue
    COMPREPLY+=("$id")
    [[ -z "$title" ]] || labels+=("$id  $title")
  done < <("\${COMP_WORDS[0]}" completion candidates "$COMP_CWORD" -- "\${COMP_WORDS[@]}" 2>/dev/null)
  # Only task IDs have titles. Bare commands and flags need no legend.
  # Keep native matches separate from display labels for ID-only insertion.
  if (( \${#labels[@]} > 0 )); then
    printf '\\n' >&2
    printf '%s\\n' "\${labels[@]}" >&2
  fi
}
complete -F _shortbow_complete shortbow
`;
  return `#compdef shortbow
_shortbow_complete() {
  local id title
  local -a ids=() descriptions=()
  while IFS=$'\\t' read -r id title; do
    [[ -n "$id" ]] || continue
    ids+=("$id")
    descriptions+=("$id\${title:+  $title}")
  done < <("\${words[1]}" completion candidates "$((CURRENT - 1))" -- "\${words[@]}" 2>/dev/null)
  (( \${#ids[@]} )) && compadd -Q -d descriptions -- "\${ids[@]}"
}
compdef _shortbow_complete shortbow
`;
}
