<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Web;

use App\Core\Contact\Application\ContactStoreFailures;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;

/**
 * The gate of the modules asks the database before every request, so with the database away a sent form never reaches its
 * controller (#3012). The gate stays closed; the visitor gets the form back as after every other refusal, nothing is submitted.
 */
#[AsEventListener]
final readonly class ContactFormAwayListener
{
    public function __construct(private ContactStoreFailures $failures, private ContactFormController $form)
    {
    }

    public function __invoke(ExceptionEvent $event): void
    {
        $request = $event->getRequest();

        if ($event->isMainRequest() && '/contact' === $request->getPathInfo() && $request->isMethod(Request::METHOD_POST) && $this->failures->isTemporary($event->getThrowable())) {
            $event->setResponse($this->form->away($request));
        }
    }
}
