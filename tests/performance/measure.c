#include <libproc.h>
#include <sys/resource.h>
#include <stdio.h>
#include <stdlib.h>
int main(int argc, char **argv) {
  for (int i=1; i<argc; i++) {
    struct rusage_info_v2 usage = {0};
    int pid = atoi(argv[i]);
    if (!proc_pid_rusage(pid, RUSAGE_INFO_V2, (rusage_info_t *)&usage)) {
      printf("%d %llu %llu\n", pid, usage.ri_phys_footprint, usage.ri_resident_size);
    }
  }
}
