"""Nonblocking account locks, released by the OS on process exit."""
import sys
if sys.platform != "win32":
    from fcntl import flock, LOCK_EX, LOCK_NB, LOCK_UN
else:
    import errno
    import msvcrt
    import os

    LOCK_EX, LOCK_NB, LOCK_UN = 1, 2, 4

    def flock(file, flags):
        fd = file if isinstance(file, int) else file.fileno()
        os.lseek(fd, 0, os.SEEK_SET)
        try:
            msvcrt.locking(fd, msvcrt.LK_UNLCK if flags == LOCK_UN else msvcrt.LK_NBLCK, 1)
        except OSError as exc:
            if flags != LOCK_UN and exc.errno in (errno.EACCES, errno.EAGAIN, errno.EDEADLK):
                raise BlockingIOError from exc
            raise
