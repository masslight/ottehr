import { formatAllergyWithReactions } from 'utils/lib/fhir/allergy-reactions';
import { NOTE_TYPE } from 'utils/lib/types/api/chart-data/chart-data.types';
import { drawBlockHeader } from '../../helpers/render/blockHeader';
import { drawRegularText } from '../../helpers/render/regularText';
import { createConfiguredSection, DataComposer } from '../../pdf-common';
import { AllergiesData, PdfSection } from '../../types';
import { AllChartData } from '../../visit-details-pdf/types';

export const composeAllergies: DataComposer<{ allChartData: AllChartData }, AllergiesData> = ({ allChartData }) => {
  const { chartData, additionalChartData } = allChartData;
  // "Aspirin (hives, itching)": the visit note PDF and the discharge summary both list these.
  const allergies = (chartData.allergies ?? [])
    .filter((allergy) => allergy.current === true && allergy.name)
    .map((allergy) => formatAllergyWithReactions(allergy.name ?? '', allergy.reactions));
  const allergiesNotes = additionalChartData?.notes
    ?.filter((note) => note.type === NOTE_TYPE.ALLERGY)
    ?.map((note) => note.text);
  return {
    allergies,
    allergiesNotes,
  };
};

export const createAllergiesSection = <TData extends { allergies?: AllergiesData }>(): PdfSection<
  TData,
  AllergiesData
> => {
  return createConfiguredSection(null, () => ({
    title: 'Allergies',
    dataSelector: (data) => data.allergies,
    shouldRender: (sectionData) => !!sectionData.allergies?.length || !!sectionData.allergiesNotes?.length,
    render: (client, data, styles) => {
      if (data.allergies?.length) {
        data.allergies.forEach((allergy) => {
          client.drawText(allergy, styles.textStyles.regularText);
        });
      } else {
        client.drawText('No known allergies', styles.textStyles.regularText);
      }
      if (data.allergiesNotes && data.allergiesNotes.length > 0) {
        drawBlockHeader(client, styles, 'Allergies notes', styles.textStyles.blockSubHeader);
        data.allergiesNotes.forEach((record) => {
          drawRegularText(client, styles, record);
        });
      }
      client.drawSeparatedLine(styles.lineStyles.separator);
    },
  }));
};
