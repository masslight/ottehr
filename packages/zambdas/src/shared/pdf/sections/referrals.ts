import { PdfSection, ReferralsData } from '../types';
import { createTitledLinesSection } from './titledLines';

export const createReferralsSection = <TData extends { referrals?: ReferralsData }>(): PdfSection<
  TData,
  ReferralsData
> =>
  createTitledLinesSection({
    title: 'Referrals',
    dataSelector: (data: TData) => data.referrals,
    blocks: (data) => data.referrals,
  });
