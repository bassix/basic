<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use Doctrine\ORM\Query\AST\Functions\FunctionNode;
use Doctrine\ORM\Query\AST\InputParameter;
use Doctrine\ORM\Query\AST\PathExpression;
use Doctrine\ORM\Query\Parser;
use Doctrine\ORM\Query\SqlWalker;
use Doctrine\ORM\Query\TokenType;

/** The same predicate for ORM pages and totals as for the DBAL comment list. */
final class CustomerMatchFunction extends FunctionNode
{
    private ?PathExpression $email = null;
    private ?InputParameter $customer = null;
    private ?InputParameter $member = null;

    public function parse(Parser $parser): void
    {
        $parser->match(TokenType::T_IDENTIFIER);
        $parser->match(TokenType::T_OPEN_PARENTHESIS);
        $this->email = $parser->StateFieldPathExpression();
        $parser->match(TokenType::T_COMMA);
        $this->customer = $parser->InputParameter();

        if ($parser->getLexer()->isNextToken(TokenType::T_COMMA)) {
            $parser->match(TokenType::T_COMMA);
            $this->member = $parser->InputParameter();
        }
        $parser->match(TokenType::T_CLOSE_PARENTHESIS);
    }

    public function getSql(SqlWalker $sqlWalker): string
    {
        if (!$this->email instanceof PathExpression || !$this->customer instanceof InputParameter) {
            throw new \LogicException('Parse CUSTOMER_MATCH before generating SQL.');
        }
        $member = $this->member;
        $condition = CustomerMatch::condition(
            $sqlWalker->getConnection(),
            $sqlWalker->walkPathExpression($this->email),
            $sqlWalker->walkInputParameter($this->customer),
            $member instanceof InputParameter ? static fn (): string => $sqlWalker->walkInputParameter($member) : null,
        );

        return '(CASE WHEN ' . $condition . ' THEN 1 ELSE 0 END)';
    }
}
