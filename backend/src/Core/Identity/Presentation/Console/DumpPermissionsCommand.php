<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Console;

use App\Core\Identity\Presentation\Security\ActionMatrix;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Routing\RouterInterface;

/**
 * Writes the permission matrix (R-32-39) to `docs/permissions.md` and the operations of a build-out's own modules
 * (R-42-13) to `docs/project/permissions.md`. It refuses, and writes nothing, while an operation under `/api/admin/**`
 * or `/api/me**` lacks exactly one catalogued action.
 */
#[AsCommand(
    name: 'app:permissions:dump',
    description: 'Write docs/permissions.md from the action every admin and own-account operation declares, '
        . 'and docs/project/permissions.md for the operations of project modules.',
)]
final readonly class DumpPermissionsCommand
{
    public function __construct(
        private RouterInterface $router,
        private ActionMatrix $matrix,
        #[Autowire('%kernel.project_dir%/../docs/permissions.md')]
        private string $target,
        #[Autowire('%kernel.project_dir%/../docs/project/permissions.md')]
        private string $projectTarget,
    ) {
    }

    public function __invoke(
        OutputInterface $output,
        #[Option('File to write instead of docs/permissions.md; the project matrix is then left alone', name: 'output')]
        ?string $file = null,
    ): int {
        ['rows' => $rows, 'project' => $project, 'customer' => $customer, 'problems' => $problems] = $this->matrix->of($this->router->getRouteCollection());

        if ([] !== $problems) {
            foreach ($problems as $problem) {
                $output->writeln('<error>' . $problem . '</error>');
            }

            return Command::FAILURE;
        }
        $documents = [$file ?? $this->target => ActionMatrix::markdown($rows, $customer)];

        if (null === $file && [] !== $project) {
            $documents[$this->projectTarget] = ActionMatrix::projectMarkdown($project);
        }

        foreach ($documents as $path => $markdown) {
            if ((!is_dir(\dirname($path)) && !mkdir(\dirname($path), recursive: true)) || false === file_put_contents($path, $markdown)) {
                $output->writeln('<error>Could not write ' . $path . '.</error>');

                return Command::FAILURE;
            }
        }
        $output->writeln(\sprintf('%d operations written to %s.', \count($rows), $file ?? $this->target));

        if (isset($documents[$this->projectTarget])) {
            $output->writeln(\sprintf('%d project operations written to %s.', \count($project), $this->projectTarget));
        }

        return Command::SUCCESS;
    }
}
