import { Directive, input } from '@angular/core';

import { type TypeRow } from './styleguide-data';

/** Like Swatch, paints generated token data rather than making a component design decision. */
@Directive({
  selector: '[bxTypeSpecimen]',
  host: {
    '[style.font-family]': "'var(--bx-font-' + bxTypeSpecimen().family + ')'",
    '[style.font-size]':
      'bxTypeSpecimenMobile() ? bxTypeSpecimen().mobileSize : bxTypeSpecimen().size',
    '[style.line-height]': 'bxTypeSpecimen().lineHeight',
    '[style.font-weight]': 'bxTypeSpecimen().weight',
    '[style.letter-spacing]': 'bxTypeSpecimen().letterSpacing',
  },
})
export class TypeSpecimen {
  public readonly bxTypeSpecimen = input.required<TypeRow>();
  public readonly bxTypeSpecimenMobile = input(false);
}

interface DepthValue {
  shadow?: string;
  blur?: number;
}

/** Generated depth values use the same data-only host-binding contract as the colour swatches. */
@Directive({
  selector: '[bxDepthSpecimen]',
  host: {
    '[style.box-shadow]': 'bxDepthSpecimen().shadow ?? null',
    '[style.filter]':
      "bxDepthSpecimen().blur === undefined ? null : 'blur(' + bxDepthSpecimen().blur + 'px)'",
  },
})
export class DepthSpecimen {
  public readonly bxDepthSpecimen = input.required<DepthValue>();
}
