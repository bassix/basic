<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Console;

use App\Core\Media\Application\MediaWriteLock;
use Symfony\Component\Console\ConsoleEvents;
use Symfony\Component\Console\Event\ConsoleCommandEvent;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;

/** Refuse consumption before the worker can mutate data on unproven lock storage. */
#[AsEventListener(event: ConsoleEvents::COMMAND)]
final readonly class MediaWorkerLockCheck
{
    public function __construct(private MediaWriteLock $lock)
    {
    }

    public function __invoke(ConsoleCommandEvent $event): void
    {
        if ('messenger:consume' !== $event->getCommand()?->getName()) {
            return;
        }
        $receivers = $event->getInput()->getArgument('receivers');

        $onlyOtherReceivers = is_array($receivers)
            && [] !== $receivers
            && !in_array('media', $receivers, true)
            && true !== $event->getInput()->getOption('all');

        if ($onlyOtherReceivers) {
            return;
        }

        try {
            $this->lock->check();
        } catch (\RuntimeException $error) {
            $event->getOutput()->writeln($error->getMessage(), OutputInterface::OUTPUT_RAW);
            $event->disableCommand();
        }
    }
}
