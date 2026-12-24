// One line per process of this user: pid, parent, responsible process,
// physical footprint, resident size, CPU seconds, name (scripts/processes.mjs).
#include <libproc.h>
#include <mach/mach_time.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/proc_info.h>
#include <sys/resource.h>

extern pid_t responsibility_get_pid_responsible_for_pid(pid_t pid);

int main(void) {
  mach_timebase_info_data_t base;
  mach_timebase_info(&base);
  int size = proc_listpids(PROC_ALL_PIDS, 0, NULL, 0) + 4096;
  pid_t *pids = calloc(1, size);
  int count = proc_listpids(PROC_ALL_PIDS, 0, pids, size) / (int)sizeof(pid_t);
  for (int i = 0; i < count; i++) {
    struct proc_bsdinfo info;
    struct rusage_info_v4 usage;
    char path[PROC_PIDPATHINFO_MAXSIZE] = "";
    if (pids[i] <= 0 || proc_pidinfo(pids[i], PROC_PIDTBSDINFO, 0, &info, sizeof info) <= 0) continue;
    if (proc_pid_rusage(pids[i], RUSAGE_INFO_V4, (rusage_info_t *)&usage) != 0) continue;
    proc_pidpath(pids[i], path, sizeof path);
    char *name = path;
    for (char *c = path; *c; c++)
      if (*c == '/') name = c + 1;
    double cpu = (double)(usage.ri_user_time + usage.ri_system_time) * base.numer / base.denom / 1e9;
    printf("%d\t%d\t%d\t%llu\t%llu\t%.4f\t%s\n", pids[i], info.pbi_ppid, responsibility_get_pid_responsible_for_pid(pids[i]), usage.ri_phys_footprint, usage.ri_resident_size, cpu, name);
  }
  return 0;
}
