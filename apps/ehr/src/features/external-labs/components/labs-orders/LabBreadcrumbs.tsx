import { FC, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { BaseBreadcrumbs } from 'src/components/BaseBreadcrumbs';
import { dataTestIds } from 'src/constants/data-test-ids';
import { useExternalLabsUrls } from '../../embed/externalLabsUrls';

interface LabBreadcrumbsProps {
  sectionName: string;
  children: React.ReactNode;
}

export const LabBreadcrumbs: FC<LabBreadcrumbsProps> = ({ sectionName, children }) => {
  const { id: appointmentIdFromUrl } = useParams();
  const { isEmbed, listUrl } = useExternalLabsUrls();

  const baseCrumb = useMemo(
    () => ({
      label: 'External Labs',
      path: appointmentIdFromUrl
        ? isEmbed
          ? listUrl(appointmentIdFromUrl)
          : `/in-person/${appointmentIdFromUrl}/external-lab-orders`
        : null,
    }),
    [appointmentIdFromUrl, isEmbed, listUrl]
  );

  return (
    <BaseBreadcrumbs
      sectionName={sectionName}
      baseCrumb={baseCrumb}
      dataTestId={dataTestIds.externalLabs.labsBreadCrumbs}
    >
      {children}
    </BaseBreadcrumbs>
  );
};
