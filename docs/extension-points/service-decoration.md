# Service decoration

Project services under `backend/src/Project/` are autowired and autoconfigured. Decorate with `#[AsDecorator(AntiSpamInterface::class)]`, implement the consumers' interface and inject the inner service with `#[AutowireDecorated]`. Wiring reference: `ContactFormOpenApiFactory`; the core chain is guarded by `AntiSpamChainKernelTest`.
