"""Real Readline/ZLE completion proof; invoked by completion-shells.test.ts.

Only Python's stdlib is used. Each shell has an isolated HOME and a controlling
terminal, not a pipe masquerading as interactive input.
"""
import errno
import fcntl
import json
import os
import pty
import re
import select
import signal
import struct
import sys
import termios
import time


def main():
    shell, kind = sys.argv[1:]
    pid, master = pty.fork()
    if pid == 0:
        env = dict(os.environ, TERM="xterm", LC_ALL="C", INPUTRC="/dev/null")
        args = [shell, "--noprofile", "--norc", "-i"] if kind == "bash" else [shell, "-f", "-i"]
        os.execve(shell, args, env)

    transcript = bytearray()
    fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 500, 0, 0))

    def send(text):
        os.write(master, text.encode())

    def wait_for(predicate, description):
        deadline = time.monotonic() + 6
        while time.monotonic() < deadline:
            if predicate():
                return
            ready, _, _ = select.select([master], [], [], 0.1)
            if ready:
                try:
                    chunk = os.read(master, 65536)
                except OSError as error:
                    if error.errno == errno.EIO:
                        raise AssertionError("shell exited while waiting for " + description)
                    raise
                if not chunk:
                    break
                transcript.extend(chunk)
        raise AssertionError("timed out waiting for " + description)

    def plain():
        # Strip terminal control sequences, not shell data such as literal [x].
        text = transcript.decode(errors="replace")
        text = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", text)
        text = re.sub(r"\x1b\][^\x07]*(?:\x07|\x1b\\)", "", text)
        return text.replace("\r", "")

    try:
        setup = "PS1='__PTY_READY__ '; PS2=''; "
        if kind == "zsh":
            setup += "autoload -Uz compinit; compinit -D -i; bindkey -e; unsetopt BEEP; "
            setup += "zstyle ':completion:*' menu no; "
        else:
            setup += "bind 'set bell-style none'; bind 'set completion-query-items 0'; "
        # The token is split so the echoed setup command cannot satisfy readiness.
        setup += 'source "$INTEGRATION"; printf "__%s__\\n" INITIALIZED\n'
        send(setup)
        wait_for(lambda: "__INITIALIZED__" in plain(), "shell initialization")
        transcript.clear()
        command = os.environ.get("PTY_COMMAND", "shortbow show")
        prefix = os.environ.get("PTY_PREFIX", "q")
        unique_prefix = os.environ.get("PTY_UNIQUE_PREFIX", "qa")
        # Bash can spend the first TAB extending a common prefix, then needs
        # two more TABs to list matches. Zsh lists on the original double TAB.
        tabs = "\t\t\t" if kind == "bash" else "\t\t"
        send(command + " " + prefix + tabs)
        with open(os.environ["ROWS"]) as rows:
            titles = [row.rstrip("\n").split("\t", 1)[1] for row in rows]
        wait_for(lambda: all(title in plain() for title in titles), "complete TAB description listing")
        display = plain()
        if "candidate diagnostic must be hidden" in display:
            raise AssertionError("candidate stderr leaked into the terminal")
        # Cancel the ambiguous line and actually submit a uniquely completed ID.
        send("\x15" + command + " " + unique_prefix + "\t\n")
        wait_for(lambda: "__SHORTBOW_EXECUTED__" in plain(), "execution after unique TAB completion")
        print(json.dumps({"display": display}))
    except Exception:
        sys.stderr.write("PTY transcript:\n" + transcript.decode(errors="replace") + "\n")
        raise
    finally:
        try:
            os.killpg(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        os.close(master)
        os.waitpid(pid, 0)


if __name__ == "__main__":
    main()
