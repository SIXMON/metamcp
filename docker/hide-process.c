/*
 * Preloaded into MetaMCP's own processes (see docker-entrypoint.sh).
 *
 * STDIO MCP servers run as the same user as MetaMCP, and Linux lets a process
 * read the environment and memory of the others of its user. A process that is
 * not "dumpable" is left out of that rule, without any privilege. The flag is
 * lost when another program is started, so each process sets it for itself.
 */
#include <sys/prctl.h>

__attribute__((constructor)) static void hide_process(void) {
  prctl(PR_SET_DUMPABLE, 0, 0, 0, 0);
}
