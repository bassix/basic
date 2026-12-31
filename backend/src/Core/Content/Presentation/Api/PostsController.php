<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api;

use App\Core\Content\Application\PostDiscovery;
use App\Core\Content\Application\PostReads;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

#[AsController]
final readonly class PostsController
{
    public function __construct(private PostReads $posts, private PostDiscovery $discovery, #[Autowire('%env(APP_PUBLIC_BASE_URL)%')] private string $origin)
    {
    }

    public function __invoke(Request $request, string $kind): Response
    {
        $locale = $request->query->getString('locale', 'en');
        $filter = static function (string $name) use ($request): ?string {
            $value = $request->query->getString($name);

            if (strlen($value) > 1024) {
                throw new NotFoundHttpException();
            }

            return '' === $value ? null : $value;
        };
        $response = match ($kind) {
            'posts'              => new JsonResponse($this->posts->posts($locale, $request->query->getInt('page', 1), $filter('listing'), $filter('category'), $filter('tag'))),
            'categories', 'tags' => new JsonResponse(['items' => $this->posts->terms($locale, 'tags' === $kind ? 'tag' : 'category')]),
            'sitemap'            => new JsonResponse(['items' => $this->discovery->sitemap()]),
            'feed'               => $this->feed($locale, $filter('listing')),
            default              => throw new NotFoundHttpException(),
        };
        $body = $response->getContent();
        $response->setPublic()->setMaxAge(60)->setEtag(hash('sha256', false === $body ? '' : $body));
        $response->headers->addCacheControlDirective('no-cache');
        $response->setVary('Accept');
        $response->isNotModified($request);

        return $response;
    }

    private function feed(string $locale, ?string $listing): Response
    {
        $feed = $this->discovery->feed($locale, $listing);
        $xml = new \XMLWriter();
        $xml->openMemory();
        $xml->startDocument('1.0', 'UTF-8');
        $xml->startElementNs(null, 'feed', 'http://www.w3.org/2005/Atom');
        $origin = rtrim($this->origin, '/');
        $href = $origin . $feed['href'];
        $xml->writeElement('id', $href);
        $name = $this->discovery->siteName() ?? (string) parse_url($origin, PHP_URL_HOST);
        $xml->writeElement('title', $name);
        $xml->startElement('author');
        $xml->writeElement('name', $name);
        $xml->endElement();
        $xml->writeElement('updated', $feed['updatedAt']);
        $xml->startElement('link');
        $xml->writeAttribute('rel', 'self');
        $xml->writeAttribute('href', $href);
        $xml->endElement();

        foreach ($feed['items'] as $item) {
            $xml->startElement('entry');
            $xml->writeElement('id', 'urn:uuid:' . $item['id']);
            $xml->writeElement('title', $item['title']);
            $xml->writeElement('published', $item['publishedAt']);
            $xml->writeElement('updated', $item['updatedAt']);
            $xml->writeElement('summary', $item['summary']);
            $xml->startElement('link');
            $xml->writeAttribute('href', $origin . $item['url']);
            $xml->endElement();
            $xml->endElement();
        }
        $xml->endElement();

        $headers = ['Content-Type' => 'application/atom+xml; charset=UTF-8'];

        if (isset($feed['redirectPath'])) {
            $headers['Content-Location'] = $feed['redirectPath'];
        }

        return new Response($xml->outputMemory(), headers: $headers);
    }
}
