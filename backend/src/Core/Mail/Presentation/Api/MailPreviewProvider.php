<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Mail\Application\MailPreviews;
use App\Core\Mail\Presentation\Api\Resource\MailPreview;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** @implements ProviderInterface<MailPreview> */
final readonly class MailPreviewProvider implements ProviderInterface
{
    public function __construct(private MailPreviews $previews)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): MailPreview
    {
        if (!isset($uriVariables['template'])) {
            return new MailPreview(templates: [...MailPreviews::TEMPLATES, ...array_keys(MailPreviews::VARIANTS)], locales: MailPreviews::LOCALES);
        }
        $rendered = $this->previews->render((string) $uriVariables['template'], (string) ($uriVariables['locale'] ?? '')) ?? throw new NotFoundHttpException();

        return new MailPreview($rendered['subject'], $rendered['html'], $rendered['text']);
    }
}
