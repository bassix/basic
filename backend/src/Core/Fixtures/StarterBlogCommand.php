<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Shared\Application\InitialContent;
use App\Core\Shared\Application\Rejected;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Exception as DatabaseException;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

final readonly class StarterBlogCommand implements InitialContent
{
    public function __construct(
        private SetDemo $sets,
        private Connection $db,
        #[Autowire('%kernel.environment%')]
        private string $environment,
        #[Autowire('%app.starter_presentation%')]
        private bool $presentation,
        #[Autowire('%kernel.project_dir%/../fixtures/demo')]
        private string $directory,
    ) {
    }

    public function prepare(bool $native): ?\Closure
    {
        if ('dev' !== $this->environment || !$this->presentation || is_file($this->directory . '/../../.starter.lock') || $this->directory !== $this->sets->root('starter')) {
            return null;
        }

        $empty = array_all(['app_user', 'settings', 'blog_post', 'managed_page', 'page', 'content'], fn (string $table): bool => false === $this->db->fetchOne('SELECT 1 FROM ' . $table . ' LIMIT 1'));

        return $empty ? fn (): string => $this->load($native) : null;
    }

    private function load(bool $native): string
    {
        $command = 'make demo ARGS="--set starter' . ($native ? ' --native' : '');

        try {
            $set = DemoSet::read($this->directory, 'starter');
            $this->sets->loadSet($set, false);
        } catch (BlogUnavailable $error) {
            return $error->getMessage() . ', then run ' . $command . '".';
        } catch (\Throwable $error) {
            return $this->cause($error) . ' To finish loading starter posts, run ' . $command . ' --overwrite".';
        }

        return sprintf('Loaded %d starter posts with pictures. To remove them, move the Versions posts to the trash in the admin area.', count($set->contents));
    }

    private function cause(\Throwable $error): string
    {
        // Only repeat fixed messages. Driver and filesystem errors can contain credentials or paths.
        $message = $error->getMessage();

        return match (true) {
            $error instanceof Rejected          => 'The starter import was rejected (' . $message . ').',
            $error instanceof DatabaseException => 'A database error interrupted the starter import.',
            \in_array($message, [
                'Demo media did not become ready.',
                'Image lock unavailable.',
                'Image import failed.',
                'Image metadata unavailable.',
                'Could not hash demo media.',
                'A media folder of the demo set could not be created.',
                'The demo set manifest is invalid.',
                'Unknown demo set.',
                'Invalid demo content entry.',
            ], true)                                                                      => $message,
            $error->getPrevious() instanceof \Throwable                                   => $this->cause($error->getPrevious()),
            $error instanceof \InvalidArgumentException, $error instanceof \JsonException => 'The starter set contains invalid data.',
            default                                                                       => 'The starter import failed with ' . get_debug_type($error) . '.',
        };
    }
}
