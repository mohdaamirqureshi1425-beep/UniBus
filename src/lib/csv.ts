export interface ParsedCsvRow {
  rowNumber: number;
  data: Record<string, string>;
}

export interface ParsedCsvResult {
  headers: string[];
  rows: ParsedCsvRow[];
}

/**
 * RFC-4180 compliant CSV parser supporting UTF-8 BOM, quoted fields,
 * escaped quotes (""), and CRLF/LF line endings.
 */
export function parseCsvText(rawText: string): ParsedCsvResult {
  const text = rawText.replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let currentField = '';
  let currentRow: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i++;
      }
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        records.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        records.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((cell) => cell.length > 0)) {
      records.push(currentRow);
    }
  }

  if (records.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = records[0].map((h) =>
    h
      .toLowerCase()
      .trim()
      .replace(/[\s-]+/g, '_')
  );

  const rows: ParsedCsvRow[] = [];
  for (let idx = 1; idx < records.length; idx++) {
    const values = records[idx];
    const data: Record<string, string> = {};
    for (let col = 0; col < headers.length; col++) {
      data[headers[col]] = (values[col] ?? '').trim();
    }
    rows.push({
      rowNumber: idx + 1,
      data,
    });
  }

  return { headers, rows };
}

export const SAMPLE_ROUTE_STOPS_CSV = [
  'route_code,route_name,direction,stop_code,stop_name,landmark,stop_order,offset_minutes,latitude,longitude',
  'R01-KPHB,KPHB Colony to CBIT Campus,TO_CAMPUS,KPHB,KPHB Metro Gate,Near JNTU Kukatpally Metro,1,0,17.494800,78.399600',
  'R01-KPHB,KPHB Colony to CBIT Campus,TO_CAMPUS,JNTU,JNTU Crossroads,Opposite Nexus Mall,2,8,17.489200,78.391900',
  'R01-KPHB,KPHB Colony to CBIT Campus,TO_CAMPUS,MIYAPUR,Miyapur X Roads,Metro Pillar A618,3,18,17.496700,78.361400',
  'R01-KPHB,KPHB Colony to CBIT Campus,TO_CAMPUS,GACHIBOWLI,Gachibowli Circle,ORR Flyover Ramp,4,35,17.440100,78.348900',
  'R02-DILSUKH,Dilsukhnagar to CBIT Campus,TO_CAMPUS,DSNR,Dilsukhnagar Bus Depot,Near Metro Exit B,1,0,17.368800,78.524700',
  'R02-DILSUKH,Dilsukhnagar to CBIT Campus,TO_CAMPUS,MEHDIPATNAM,Mehdipatnam Rythu Bazar,PVNR Pillar 12,2,25,17.395800,78.440000',
].join('\n');

export const SAMPLE_STUDENTS_CSV = [
  'roll_number,full_name,phone,email,department,academic_year,route_code,stop_code,pass_status,pass_valid_until,approve_immediately',
  '22CE101,Ananya Reddy,9848011223,ananya.reddy@cbit.ac.in,CSE,3,R01-KPHB,KPHB,ACTIVE,2027-05-31,true',
  '22EC104,Karthik Rao,9848022334,karthik.rao@cbit.ac.in,ECE,3,R01-KPHB,GACHIBOWLI,ACTIVE,2027-05-31,true',
  '23IT019,Sana Begum,9848033445,sana.begum@cbit.ac.in,IT,2,R02-DILSUKH,MEHDIPATNAM,ACTIVE,2027-05-31,true',
].join('\n');
