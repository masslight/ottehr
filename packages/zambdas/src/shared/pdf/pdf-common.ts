import fs from 'node:fs';
import { FormFieldsDisplayItem, FormFieldSection } from 'config-types/config/form-fields';
import { PDFImage } from 'pdf-lib';
import { AppointmentContext, evaluateFieldTriggers } from 'utils/lib/config-helpers/patient-record';
import { getPresignedURL } from 'utils/lib/helpers/presigned-file-url/helpers';
import { PATIENT_RECORD_CONFIG } from 'utils/lib/ottehr-config/patient-record';
import { Secrets } from 'utils/lib/secrets';
import { detectMimeTypeFromBytes, MIME_TYPES } from 'utils/lib/utils/file';
import { uploadPDF } from 'utils/lib/utils/pdf';
import { makeZ3Url } from '../presigned-file-urls/helpers';
import { LOGO_BOTTOM_GAP, PDF_CLIENT_STYLES } from './pdf-consts';
import { createPdfClient, getPdfLogo, getPdfLogoDimensions, PdfInfo } from './pdf-utils';
import {
  AssetPaths,
  ImageReference,
  PdfAssets,
  PdfClient,
  PdfData,
  PdfHeaderSection,
  PdfResult,
  PdfSection,
  PdfStyles,
  UploadMetadata,
} from './types';

export type DataComposer<TInput, TOutput extends PdfData> = (input: TInput) => TOutput;

export type StyleFactory = (assets: PdfAssets) => PdfStyles;

export interface PdfHeaderConfig<TData extends PdfData> {
  title: string | ((data: TData) => string);
  /**
   * `'right'` (default): title in the right column, right section beneath it.
   * `'banner'`: full-width title on its own row (aligned per the `header` style), sections below it.
   */
  titleLayout?: 'right' | 'banner';
  logo?: {
    maxWidth: number;
    maxHeight: number;
  };
  leftSection?: PdfHeaderSection<TData, any>;
  rightSection?: PdfHeaderSection<TData, any>;
}

export interface PdfRenderConfig<TData extends PdfData> {
  header: PdfHeaderConfig<TData>;
  headerBodySeparator?: boolean;
  numberPages?: boolean;
  assetPaths: AssetPaths;
  styleFactory: StyleFactory;
  sections: PdfSection<TData, any>[];
}

interface ImageLoader {
  loadImage: (url: string) => Promise<ArrayBuffer>;
  embedImage: (client: PdfClient, imageData: ArrayBuffer, url: string) => Promise<PDFImage>;
}

// exported for unit tests
export const createImageLoader = (token: string): ImageLoader => ({
  loadImage: async (url: string): Promise<ArrayBuffer> => {
    console.log(`Loading image from: ${url}`);
    const presignedUrl = await getPresignedURL(url, token);

    const res = await fetch(presignedUrl);

    return await res.arrayBuffer();
  },

  // The decoder is chosen from the BYTES, never from the url: the stored object's extension comes
  // from the browser's extension-derived File.type, so a JPEG uploaded as "insurance-card-front-2.png"
  // used to take the PNG branch, throw "The input is not a PNG file!", and get swallowed by
  // loadAndEmbedImages — the card silently vanished from the PDF. (The same JPEG named "card.dat"
  // rendered fine, because the unknown-extension branch tried both decoders.)
  embedImage: async (client: PdfClient, imageData: ArrayBuffer, url: string): Promise<PDFImage> => {
    const bytes = new Uint8Array(imageData);
    const detectedType = detectMimeTypeFromBytes(bytes);

    if (detectedType === MIME_TYPES.PNG) {
      console.log(`Embedding PNG image from ${url}`);
      return await client.embedImage(Buffer.from(bytes));
    }
    if (detectedType === MIME_TYPES.JPEG) {
      console.log(`Embedding JPEG image from ${url}`);
      return await client.embedJpg(Buffer.from(bytes));
    }

    // Not a format we can name (HEIC, a Z3 error document, a truncated upload). Keep the previous
    // best-effort behavior rather than failing outright: pdf-lib may still accept the bytes.
    console.warn(`Unrecognized image format for ${url} (${bytes.length} bytes), attempting JPEG`);
    try {
      return await client.embedJpg(Buffer.from(bytes));
    } catch {
      console.warn(`Failed as JPEG, trying PNG for ${url}`);
      return await client.embedImage(Buffer.from(bytes));
    }
  },
});

const collectImageReferences = <TData extends PdfData>(
  data: TData,
  sections: PdfSection<TData, any>[]
): ImageReference[] => {
  const imageRefs: ImageReference[] = [];

  for (const section of sections) {
    const sectionData = section.dataSelector(data);
    if (!sectionData) continue;

    if (section.extractImages) {
      const refs = section.extractImages(sectionData);
      imageRefs.push(...refs);
    }
  }

  return imageRefs;
};

const loadAndEmbedImages = async (
  imageRefs: ImageReference[],
  pdfClient: PdfClient,
  imageLoader: ImageLoader
): Promise<Record<string, PDFImage>> => {
  const images: Record<string, PDFImage> = {};

  const uniqueRefs = Array.from(new Map(imageRefs.map((ref) => [ref.key, ref])).values());

  console.log(`Loading ${uniqueRefs.length} unique images...`);

  await Promise.all(
    uniqueRefs.map(async (ref) => {
      try {
        const imageData = await imageLoader.loadImage(ref.url);
        const embeddedImage = await imageLoader.embedImage(pdfClient, imageData, ref.url);
        images[ref.key] = embeddedImage;
        console.log(`Successfully loaded image: ${ref.key}`);
      } catch (error) {
        console.error(`Failed to load image ${ref.key} from ${ref.url}:`, error);
      }
    })
  );

  console.log(`Loaded ${Object.keys(images).length} images successfully`);

  return images;
};

const renderPdfHeader = <TData extends PdfData>(
  pdfClient: PdfClient,
  data: TData,
  config: PdfHeaderConfig<TData>,
  styles: PdfStyles,
  assets: PdfAssets
): void => {
  console.log('In renderPdfHeader');
  console.log('Header config:', {
    title: config.title,
    hasLogo: !!config.logo,
    hasLeftSection: !!config.leftSection,
    hasRightSection: !!config.rightSection,
  });
  console.log('Styles available:', {
    textStyles: Object.keys(styles.textStyles),
    hasHeaderStyle: !!styles.textStyles.header,
  });
  let headerStartY = pdfClient.getY();
  const pageWidth = pdfClient.getRightBound() - pdfClient.getLeftBound();
  const columnWidth = pageWidth / 2;
  const leftX = pdfClient.getLeftBound();
  const rightX = leftX + columnWidth;

  let leftHeight = 0;
  let rightHeight = 0;

  const originalLeft = pdfClient.getLeftBound();
  const originalRight = pdfClient.getRightBound();

  if (config.logo && assets.logo) {
    console.log('Rendering logo...');
    const { width, height } = getPdfLogoDimensions(assets.logo, config.logo);
    console.log('Logo config:', {
      boxWidth: config.logo.maxWidth,
      boxHeight: config.logo.maxHeight,
      drawnWidth: width,
      drawnHeight: height,
    });
    pdfClient.drawImage(assets.logo, {
      width,
      height,
    });
    headerStartY -= height + LOGO_BOTTOM_GAP;
    pdfClient.setY(headerStartY);
  }

  const title = typeof config.title === 'function' ? config.title(data) : config.title;

  const renderRightSection = (): void => {
    if (!config.rightSection) return;
    const rightData = config.rightSection.dataSelector(data);
    if (rightData === undefined) return;
    if (config.rightSection.shouldRender && !config.rightSection.shouldRender(rightData)) return;
    config.rightSection.render(pdfClient, rightData, createRightAlignedStyles(styles), assets);
  };

  const renderLeftSection = (columnsStartY: number): void => {
    if (!config.leftSection) return;
    const leftData = config.leftSection.dataSelector(data);
    if (leftData === undefined) return;
    if (config.leftSection.shouldRender && !config.leftSection.shouldRender(leftData)) return;
    pdfClient.setLeftBound(leftX);
    pdfClient.setRightBound(leftX + columnWidth - 10);
    pdfClient.setY(columnsStartY);
    config.leftSection.render(pdfClient, leftData, styles, assets);
    leftHeight = columnsStartY - pdfClient.getY();
  };

  if (config.titleLayout === 'banner') {
    pdfClient.setLeftBound(originalLeft);
    pdfClient.setRightBound(originalRight);
    if (title) {
      pdfClient.drawText(title, styles.textStyles.header);
    }

    const columnsStartY = pdfClient.getY();

    pdfClient.setLeftBound(rightX + 10);
    pdfClient.setRightBound(originalRight);
    pdfClient.setY(columnsStartY);
    renderRightSection();
    rightHeight = columnsStartY - pdfClient.getY();

    renderLeftSection(columnsStartY);

    pdfClient.setLeftBound(originalLeft);
    pdfClient.setRightBound(originalRight);
    pdfClient.setY(columnsStartY - Math.max(leftHeight, rightHeight));
  } else {
    pdfClient.setLeftBound(rightX + 10);
    pdfClient.setRightBound(originalRight);
    pdfClient.drawText(title, styles.textStyles.header);

    renderRightSection();
    rightHeight = headerStartY - pdfClient.getY();

    renderLeftSection(headerStartY);

    pdfClient.setLeftBound(originalLeft);
    pdfClient.setRightBound(originalRight);
    pdfClient.setY(headerStartY - Math.max(leftHeight, rightHeight));
  }
};

const createRightAlignedStyles = (styles: PdfStyles): PdfStyles => {
  const rightAlignedTextStyles: Record<string, any> = {};

  for (const [key, style] of Object.entries(styles.textStyles)) {
    rightAlignedTextStyles[key] = {
      ...style,
      side: 'right' as const,
    };
  }

  return {
    ...styles,
    textStyles: rightAlignedTextStyles,
  };
};

export const renderPdf = async <TData extends PdfData>(
  data: TData,
  config: PdfRenderConfig<TData>,
  token: string
): Promise<Uint8Array> => {
  console.log('=== Starting renderPdf ===');
  console.log('Creating PDF client...');
  const pdfClient = await createPdfClient(PDF_CLIENT_STYLES);
  console.log('Loading PDF assets...');
  const baseAssets = await loadPdfAssets(pdfClient, config.assetPaths, { withLogo: !!config.header.logo });
  console.log('Base assets loaded:', Object.keys(baseAssets));
  const allSections = [
    ...(config.header.leftSection ? [config.header.leftSection] : []),
    ...(config.header.rightSection ? [config.header.rightSection] : []),
    ...config.sections,
  ];
  console.log(`Total sections (including header sections): ${allSections.length}`);
  const imageRefs = collectImageReferences(data, allSections);

  let images: Record<string, PDFImage> = {};
  if (imageRefs.length > 0 && token) {
    console.log(`Found ${imageRefs.length} images to load`);
    const imageLoader = createImageLoader(token);
    images = await loadAndEmbedImages(imageRefs, pdfClient, imageLoader);
  }
  console.log('Creating assets object...');
  const assets: PdfAssets = {
    ...baseAssets,
    images,
  };
  console.log('Assets created:', {
    fonts: Object.keys(assets.fonts),
    icons: assets.icons ? Object.keys(assets.icons) : 'none',
    logo: !!assets.logo,
    images: Object.keys(images),
  });
  console.log('Creating styles from styleFactory...');
  const styles = config.styleFactory(assets);
  console.log('Styles created:', {
    textStyles: Object.keys(styles.textStyles),
    lineStyles: Object.keys(styles.lineStyles),
  });

  console.log('\n=== Rendering PDF Header ===');
  try {
    renderPdfHeader(pdfClient, data, config.header, styles, assets);
    console.log('Header rendered successfully');
  } catch (error) {
    console.error('ERROR rendering header:', error);
    throw error;
  }

  if (config.headerBodySeparator) {
    pdfClient.drawSeparatedLine(styles.lineStyles.separator);
  }

  console.log('\n=== Rendering Body Sections ===');
  console.log(`Number of body sections: ${config.sections.length}`);
  try {
    renderBodySections(pdfClient, data, config.sections, styles, assets);
    console.log('Body sections rendered successfully');
  } catch (error) {
    console.error('ERROR rendering body sections:', error);
    throw error;
  }

  if (config.numberPages) {
    pdfClient.numberPages(styles.textStyles.pageNumber);
  }
  console.log('\n=== Saving PDF ===');
  return await pdfClient.save();
};

const renderBodySections = <TData extends PdfData>(
  pdfClient: PdfClient,
  data: TData,
  sections: PdfSection<TData, any>[],
  styles: PdfStyles,
  assets: PdfAssets
): void => {
  const originalLeft = pdfClient.getLeftBound();
  const originalRight = pdfClient.getRightBound();
  const pageWidth = originalRight - originalLeft;
  const columnWidth = pageWidth / 2;

  let currentColumn: 'left' | 'right' = 'left';
  let leftColumnY = pdfClient.getY();
  let rightColumnY = pdfClient.getY();
  let leftColumnPage = pdfClient.getCurrentPageIndex();
  let rightColumnPage = pdfClient.getCurrentPageIndex();

  for (const section of sections) {
    if (section.skip) continue;

    const sectionData = section.dataSelector(data);

    if (sectionData === undefined) continue;

    if (section.shouldRender && !section.shouldRender(sectionData, data)) {
      continue;
    }
    const title = typeof section.title === 'function' ? section.title(sectionData) : section.title;
    const layout = section.preferredWidth || 'full';

    if (layout === 'full') {
      const maxPage = Math.max(leftColumnPage, rightColumnPage);
      pdfClient.setPageByIndex(maxPage);

      let targetY;
      if (leftColumnPage === rightColumnPage) {
        // Y decreases down the page, so the point below BOTH columns is the smaller Y
        // (the taller column). Using max here would start at the shorter column's baseline
        // and overlap the taller one by the height delta.
        targetY = Math.min(leftColumnY, rightColumnY);
      } else if (leftColumnPage > rightColumnPage) {
        targetY = leftColumnY;
      } else {
        targetY = rightColumnY;
      }

      pdfClient.setY(targetY);
      pdfClient.setLeftBound(originalLeft);
      pdfClient.setRightBound(originalRight);

      if (title) {
        pdfClient.drawText(title, styles.textStyles.subHeader);
      }
      section.render(pdfClient, sectionData, styles, assets);

      leftColumnY = pdfClient.getY();
      rightColumnY = pdfClient.getY();
      leftColumnPage = pdfClient.getCurrentPageIndex();
      rightColumnPage = pdfClient.getCurrentPageIndex();
      currentColumn = 'left';
    } else if (layout === 'column') {
      if (currentColumn === 'left') {
        pdfClient.setPageByIndex(leftColumnPage);
        pdfClient.setLeftBound(originalLeft);
        pdfClient.setRightBound(originalLeft + columnWidth - 10);
        pdfClient.setY(leftColumnY);

        if (title) {
          pdfClient.drawText(title, styles.textStyles.subHeader);
        }
        section.render(pdfClient, sectionData, styles, assets);

        const newLeftColumnPage = pdfClient.getCurrentPageIndex();
        leftColumnY = pdfClient.getY();

        if (newLeftColumnPage > leftColumnPage) {
          rightColumnPage = newLeftColumnPage;
          pdfClient.setPageByIndex(rightColumnPage);
          rightColumnY = pdfClient.getPageTopY();
        }

        leftColumnPage = newLeftColumnPage;
        currentColumn = 'right';
      } else {
        pdfClient.setPageByIndex(rightColumnPage);
        pdfClient.setLeftBound(originalLeft + columnWidth + 10);
        pdfClient.setRightBound(originalRight);
        pdfClient.setY(rightColumnY);

        if (title) {
          pdfClient.drawText(title, styles.textStyles.subHeader);
        }
        section.render(pdfClient, sectionData, styles, assets);

        const newRightColumnPage = pdfClient.getCurrentPageIndex();
        rightColumnY = pdfClient.getY();

        if (newRightColumnPage > rightColumnPage) {
          leftColumnPage = newRightColumnPage;
          pdfClient.setPageByIndex(leftColumnPage);
          leftColumnY = pdfClient.getPageTopY();
        }

        rightColumnPage = newRightColumnPage;
        currentColumn = 'left';
      }
    }
  }

  pdfClient.setLeftBound(originalLeft);
  pdfClient.setRightBound(originalRight);

  const maxPage = Math.max(leftColumnPage, rightColumnPage);
  pdfClient.setPageByIndex(maxPage);

  let finalY;
  if (leftColumnPage === rightColumnPage) {
    // Below both columns is the smaller Y (taller column); see the same-page note above.
    finalY = Math.min(leftColumnY, rightColumnY);
  } else if (leftColumnPage > rightColumnPage) {
    finalY = leftColumnY;
  } else {
    finalY = rightColumnY;
  }

  pdfClient.setY(finalY);
};

export const loadPdfAssets = async (
  pdfClient: PdfClient,
  paths: AssetPaths,
  { withLogo = true }: { withLogo?: boolean } = {}
): Promise<PdfAssets> => {
  const fonts: PdfAssets['fonts'] = {};
  let icons: PdfAssets['icons'];
  let logo: PdfAssets['logo'];

  const [logoBuffer] = await Promise.all([
    withLogo ? getPdfLogo() : undefined,
    (async () => {
      if (paths.fonts) {
        for (const [key, path] of Object.entries(paths.fonts)) {
          fonts[key] = await pdfClient.embedFont(fs.readFileSync(path));
        }
      }

      if (paths.icons) {
        icons = {};
        for (const [key, path] of Object.entries(paths.icons)) {
          icons[key] = await pdfClient.embedImage(fs.readFileSync(path));
        }
      }
    })(),
  ]);

  if (logoBuffer) {
    logo = await pdfClient.embedImage(logoBuffer);
  }

  return { fonts, icons, logo };
};

export const uploadPdfToStorage = async (
  pdfBytes: Uint8Array,
  metadata: UploadMetadata,
  secrets: Secrets | null,
  token: string
): Promise<PdfInfo> => {
  const { patientId, fileName, title, bucketName, stableKey } = metadata;

  const baseFileUrl = makeZ3Url({
    secrets,
    fileName,
    bucketName,
    patientID: patientId,
    stableKey,
  });

  await uploadPDF(pdfBytes, baseFileUrl, token, patientId);

  return { title: title ?? fileName, uploadURL: baseFileUrl };
};

export const generatePdf = async <TInput, TData extends PdfData>(
  input: TInput,
  composer: DataComposer<TInput, TData>,
  renderConfig: PdfRenderConfig<TData>,
  uploadMetadata: UploadMetadata,
  secrets: Secrets | null,
  token: string
): Promise<PdfResult> => {
  console.log('Composing PDF data...');
  const data = composer(input);

  console.log('Rendering PDF...');
  const pdfBytes = await renderPdf(data, renderConfig, token);

  console.log('Uploading PDF...');
  const pdfInfo = await uploadPdfToStorage(pdfBytes, uploadMetadata, secrets, token);

  return { pdfInfo, attached: data.attachmentDocRefs };
};

export interface PdfSectionConfig {
  configKey: keyof typeof PATIENT_RECORD_CONFIG.FormFields;
  isHidden: boolean;
  hiddenFields: Set<string>;
}

const isSectionStaticallyHidden = (section: FormFieldSection): boolean =>
  Array.isArray(section.linkId)
    ? PATIENT_RECORD_CONFIG.hiddenFormSections.some((hidden) => section.linkId.includes(hidden))
    : PATIENT_RECORD_CONFIG.hiddenFormSections.includes(section.linkId);

export const createSectionConfig = (configKey: keyof typeof PATIENT_RECORD_CONFIG.FormFields): PdfSectionConfig => {
  const section = PATIENT_RECORD_CONFIG.FormFields[configKey];
  return {
    configKey,
    isHidden: isSectionStaticallyHidden(section),
    hiddenFields: new Set(section.hiddenFields ?? []),
  };
};

export const fieldFilter = (config: PdfSectionConfig) => {
  return (fieldKey: string): boolean => !config.hiddenFields.has(fieldKey);
};

/**
 * Decide whether a section's PATIENT_RECORD_CONFIG `triggers` are satisfied
 * for the given appointment context. Synthesizes the same fake
 * `FormFieldsDisplayItem` `usePatientRecordFormSection` builds in the EHR and
 * delegates to the shared `evaluateFieldTriggers` (utils), keyed by the same
 * logical form-field linkIds that `prepopulateLogicalFields` injects.
 * Returns true when the section should render — that is, when the evaluator
 * does not actively report `enabled === false` (matching EHR semantics where
 * `enabled === null` leaves the section visible).
 */
const isSectionTriggerEnabled = (section: FormFieldSection, ctx?: AppointmentContext): boolean => {
  if (!section.triggers || section.triggers.length === 0) return true;
  const enableBehavior = section.enableBehavior ?? 'any';
  const sectionAsItem: FormFieldsDisplayItem = {
    key: 'pdf-section-trigger',
    type: 'display',
    text: '',
    disabledDisplay: 'hidden',
    triggers: section.triggers,
    enableBehavior,
  };
  const formValues = {
    'appointment-service-category': ctx?.appointmentServiceCategory,
    'appointment-service-mode': ctx?.appointmentServiceMode,
    'reason-for-visit': ctx?.reasonForVisit,
  };
  return evaluateFieldTriggers(sectionAsItem, formValues, enableBehavior).enabled !== false;
};

/**
 * Wrap a section so it inherits visibility rules from
 * `PATIENT_RECORD_CONFIG.FormFields[configKey]`:
 *  - `hiddenFormSections` → static `skip` (read by `renderBodySections`).
 *  - `hiddenFields` → forwarded to the factory via `shouldShow`.
 *  - `triggers` / `enableBehavior` → evaluated per render against
 *    `rootData.appointmentContext`, composed with the section's own
 *    `shouldRender`.
 *
 * Pass `null` for `configKey` for sections that aren't configurable through
 * PATIENT_RECORD_CONFIG (e.g. payment history, visit-note bodies).
 */
export const createConfiguredSection = <TData, TSectionData>(
  configKey: keyof typeof PATIENT_RECORD_CONFIG.FormFields | null,
  sectionFactory: (shouldShow: (fieldKey: string) => boolean) => PdfSection<TData, TSectionData>
): PdfSection<TData, TSectionData> => {
  if (!configKey) {
    return sectionFactory(() => true);
  }

  const config = createSectionConfig(configKey);
  const sectionDef = PATIENT_RECORD_CONFIG.FormFields[configKey];
  const section = sectionFactory(fieldFilter(config));

  const userShouldRender = section.shouldRender;
  const wrappedShouldRender: PdfSection<TData, TSectionData>['shouldRender'] = (sectionData, rootData) => {
    // `appointmentContext` is an optional field on PdfData. PDFs that don't
    // populate it (e.g. discharge summary) evaluate section triggers against
    // undefined appointment values. That generally disables triggers that
    // require specific appointment matches (e.g. service-category =
    // 'workers-comp'), while triggers that explicitly check for missing
    // values (e.g. service-category exists answerBoolean=false) may still
    // evaluate to enabled. Configurations relying on appointment context
    // therefore need to use the appropriate trigger semantics.
    const ctx = (rootData as PdfData | undefined)?.appointmentContext;
    if (!isSectionTriggerEnabled(sectionDef, ctx)) return false;
    return userShouldRender ? userShouldRender(sectionData, rootData) : true;
  };

  return {
    ...section,
    shouldRender: wrappedShouldRender,
    skip: config.isHidden,
  };
};
