import { drawBlockHeader } from '../helpers/render/blockHeader';
import { drawRegularText } from '../helpers/render/regularText';
import { createConfiguredSection } from '../pdf-common';
import { PdfClient, PdfSection, PdfStyles } from '../types';

export interface TitledLines {
  title: string;
  lines: string[];
}

const BLOCK_GAP = 8;

export const drawTitledLines = (client: PdfClient, styles: PdfStyles, blocks: TitledLines[]): void =>
  blocks.forEach((block, index) => {
    if (index > 0) client.newLine(BLOCK_GAP);
    drawBlockHeader(client, styles, block.title, styles.textStyles.bold);
    block.lines.forEach((line) => drawRegularText(client, styles, line));
  });

export const createTitledLinesSection = <TData, TSectionData>({
  title,
  dataSelector,
  blocks,
}: {
  title: string;
  dataSelector: (data: TData) => TSectionData | undefined;
  blocks: (sectionData: TSectionData) => TitledLines[];
}): PdfSection<TData, TSectionData> =>
  createConfiguredSection(null, () => ({
    title,
    dataSelector,
    shouldRender: (sectionData) => !!blocks(sectionData).length,
    render: (client, sectionData, styles) => {
      drawTitledLines(client, styles, blocks(sectionData));
      client.drawSeparatedLine(styles.lineStyles.separator);
    },
  }));
