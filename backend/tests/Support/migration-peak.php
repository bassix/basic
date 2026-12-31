<?php

declare(strict_types=1);

// Loaded before the real console entry point, so the peak includes Symfony startup and the whole migration chain.
// Both figures: what was in use, and what PHP had taken from the system for it. The second one counts against `memory_limit`.
register_shutdown_function(static function (): void {
    printf("\nMIGRATION_PEAK_BYTES=%d\nMIGRATION_PEAK_ALLOCATED_BYTES=%d\n", memory_get_peak_usage(), memory_get_peak_usage(true));
});
