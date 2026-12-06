import React, { useState, useMemo, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Platform,
} from 'react-native';
import { TabIcon } from './TabIcon';

export interface VehicleOption {
  brand: string;
  model: string;
  type: 'motorcycle' | 'car';
  aliases?: string[];
}

export const POPULAR_MOTORCYCLES: VehicleOption[] = [
  // Honda
  { brand: 'Honda', model: 'Wave 125i', type: 'motorcycle', aliases: ['เวฟ', 'เวฟ125', 'wave', 'ฮอนด้า'] },
  { brand: 'Honda', model: 'Wave 110i', type: 'motorcycle', aliases: ['เวฟ', 'เวฟ110', 'wave', 'ฮอนด้า'] },
  { brand: 'Honda', model: 'Scoopy i', type: 'motorcycle', aliases: ['สกู๊ปปี้', 'scoopy', 'ฮอนด้า'] },
  { brand: 'Honda', model: 'Click 160', type: 'motorcycle', aliases: ['คลิก', 'คลิก160', 'click', 'ฮอนด้า'] },
  { brand: 'Honda', model: 'Click 125i', type: 'motorcycle', aliases: ['คลิก', 'คลิก125', 'click', 'ฮอนด้า'] },
  { brand: 'Honda', model: 'PCX 160', type: 'motorcycle', aliases: ['พีซีเอ็กซ์', 'pcx', 'ฮอนด้า'] },
  { brand: 'Honda', model: 'Giorno+', type: 'motorcycle', aliases: ['จีออโน่', 'giorno', 'ฮอนด้า'] },
  { brand: 'Honda', model: 'Lead 125', type: 'motorcycle', aliases: ['ลีด', 'lead', 'ฮอนด้า'] },
  { brand: 'Honda', model: 'ADV 160', type: 'motorcycle', aliases: ['เอดีวี', 'adv', 'ฮอนด้า'] },
  { brand: 'Honda', model: 'Forza 350', type: 'motorcycle', aliases: ['ฟอร์ซ่า', 'forza', 'ฮอนด้า'] },
  { brand: 'Honda', model: 'MSX 125', type: 'motorcycle', aliases: ['เอ็มเอสเอ็กซ์', 'msx', 'ฮอนด้า'] },
  { brand: 'Honda', model: 'CBR 150R', type: 'motorcycle', aliases: ['ซีบีอาร์', 'cbr', 'ฮอนด้า'] },

  // Yamaha
  { brand: 'Yamaha', model: 'Grand Filano Hybrid', type: 'motorcycle', aliases: ['ฟีลาโน่', 'filano', 'ยามาฮ่า'] },
  { brand: 'Yamaha', model: 'Fazzio', type: 'motorcycle', aliases: ['แฟซซิโอ้', 'fazzio', 'ยามาฮ่า'] },
  { brand: 'Yamaha', model: 'Aerox 155', type: 'motorcycle', aliases: ['แอร็อกซ์', 'aerox', 'ยามาฮ่า'] },
  { brand: 'Yamaha', model: 'NMAX 155', type: 'motorcycle', aliases: ['เอ็นแม็กซ์', 'nmax', 'ยามาฮ่า'] },
  { brand: 'Yamaha', model: 'XMAX 300', type: 'motorcycle', aliases: ['เอ็กซ์แม็กซ์', 'xmax', 'ยามาฮ่า'] },
  { brand: 'Yamaha', model: 'Finn', type: 'motorcycle', aliases: ['ฟินน์', 'finn', 'ยามาฮ่า'] },
  { brand: 'Yamaha', model: 'GT125', type: 'motorcycle', aliases: ['จีที125', 'gt125', 'ยามาฮ่า'] },
  { brand: 'Yamaha', model: 'Exciter 155', type: 'motorcycle', aliases: ['เอ็กไซเตอร์', 'exciter', 'ยามาฮ่า'] },

  // Vespa & Lambretta
  { brand: 'Vespa', model: 'Sprint 150', type: 'motorcycle', aliases: ['เวสป้า', 'sprint'] },
  { brand: 'Vespa', model: 'Primavera 150', type: 'motorcycle', aliases: ['เวสป้า', 'primavera'] },
  { brand: 'Vespa', model: 'GTS Super 300', type: 'motorcycle', aliases: ['เวสป้า', 'gts'] },
  { brand: 'Lambretta', model: 'X300', type: 'motorcycle', aliases: ['แลมเบรตต้า', 'lambretta'] },
  { brand: 'Lambretta', model: 'V200', type: 'motorcycle', aliases: ['แลมเบรตต้า', 'lambretta'] },

  // GPX & Suzuki & Kawasaki
  { brand: 'GPX', model: 'Drone 150', type: 'motorcycle', aliases: ['โดรน', 'drone', 'จีพีเอ็กซ์'] },
  { brand: 'GPX', model: 'Tuscany 150', type: 'motorcycle', aliases: ['ทัสคานี', 'tuscany', 'จีพีเอ็กซ์'] },
  { brand: 'Suzuki', model: 'Smash 115', type: 'motorcycle', aliases: ['สแมช', 'smash', 'ซูซูกิ'] },
  { brand: 'Suzuki', model: 'Burgman 200', type: 'motorcycle', aliases: ['เบิร์กแมน', 'burgman', 'ซูซูกิ'] },
  { brand: 'Kawasaki', model: 'Ninja 400', type: 'motorcycle', aliases: ['นินจา', 'ninja', 'คาวาซากิ'] },
  { brand: 'Kawasaki', model: 'Z400', type: 'motorcycle', aliases: ['แซด400', 'z400', 'คาวาซากิ'] },
  { brand: 'Kawasaki', model: 'D-Tracker 150', type: 'motorcycle', aliases: ['ดีแทรคเกอร์', 'dtracker', 'คาวาซากิ'] },

  // Big Bike / Classic (Royal Enfield, Ducati, BMW, Harley)
  { brand: 'Royal Enfield', model: 'Hunter 350', type: 'motorcycle', aliases: ['รอยัล', 'enfield', 'hunter'] },
  { brand: 'Royal Enfield', model: 'Classic 350', type: 'motorcycle', aliases: ['รอยัล', 'enfield', 'classic'] },
  { brand: 'Ducati', model: 'Scrambler', type: 'motorcycle', aliases: ['ดูคาติ', 'ducati'] },
  { brand: 'BMW', model: 'G 310 R', type: 'motorcycle', aliases: ['บีเอ็ม', 'bmw'] },
  { brand: 'Harley-Davidson', model: 'X440', type: 'motorcycle', aliases: ['ฮาร์ลีย์', 'harley'] },

  // EV Motorcycles (มอเตอร์ไซค์ไฟฟ้า)
  { brand: 'Deco', model: 'Sofia EV', type: 'motorcycle', aliases: ['เดโก้', 'deco', 'มอเตอร์ไซค์ไฟฟ้า', 'ev'] },
  { brand: 'Strom', model: 'Gorilla EV', type: 'motorcycle', aliases: ['สตรอม', 'strom', 'มอเตอร์ไซค์ไฟฟ้า', 'ev'] },
  { brand: 'EM', model: 'Enzo EV', type: 'motorcycle', aliases: ['อีเอ็ม', 'em', 'มอเตอร์ไซค์ไฟฟ้า', 'ev'] },
  { brand: 'Lion', model: 'Q2 EV', type: 'motorcycle', aliases: ['ไลออน', 'lion', 'มอเตอร์ไซค์ไฟฟ้า', 'ev'] },
  { brand: 'I-Motor', model: 'Vapor EV', type: 'motorcycle', aliases: ['ไอ-มอเตอร์', 'vapor', 'มอเตอร์ไซค์ไฟฟ้า', 'ev'] },

  // ตัวเลือกทั่วไป / อื่นๆ
  { brand: 'อื่นๆ', model: 'รถมอเตอร์ไซค์ยี่ห้ออื่นๆ (ระบุเอง)', type: 'motorcycle', aliases: ['อื่นๆ', 'อื่น', 'other', 'custom', 'คัสตอม', 'พ่วงข้าง', 'ซาเล้ง', 'สามล้อ'] },
];

export const POPULAR_CARS: VehicleOption[] = [
  // Toyota
  { brand: 'Toyota', model: 'Yaris Ativ', type: 'car', aliases: ['โตโยต้า', 'ยาริส', 'เอทิฟ', 'ativ'] },
  { brand: 'Toyota', model: 'Yaris', type: 'car', aliases: ['โตโยต้า', 'ยาริส', 'yaris'] },
  { brand: 'Toyota', model: 'Vios', type: 'car', aliases: ['โตโยต้า', 'วีออส', 'vios'] },
  { brand: 'Toyota', model: 'Corolla Altis', type: 'car', aliases: ['โตโยต้า', 'อัลติส', 'altis'] },
  { brand: 'Toyota', model: 'Corolla Cross', type: 'car', aliases: ['ครอส', 'cross'] },
  { brand: 'Toyota', model: 'Hilux Revo', type: 'car', aliases: ['รีโว่', 'revo', 'กระบะ', 'ไฮลักซ์'] },
  { brand: 'Toyota', model: 'Fortuner', type: 'car', aliases: ['ฟอร์จูนเนอร์', 'fortuner'] },
  { brand: 'Toyota', model: 'Veloz', type: 'car', aliases: ['เวโลซ', 'veloz'] },
  { brand: 'Toyota', model: 'Camry', type: 'car', aliases: ['แคมรี่', 'camry'] },

  // Honda
  { brand: 'Honda', model: 'City', type: 'car', aliases: ['ฮอนด้า', 'ซิตี้', 'city'] },
  { brand: 'Honda', model: 'City Hatchback', type: 'car', aliases: ['ฮอนด้า', 'ซิตี้', 'city'] },
  { brand: 'Honda', model: 'Civic', type: 'car', aliases: ['ฮอนด้า', 'ซีวิค', 'civic'] },
  { brand: 'Honda', model: 'HR-V', type: 'car', aliases: ['เอชอาร์วี', 'hrv'] },
  { brand: 'Honda', model: 'CR-V', type: 'car', aliases: ['ซีอาร์วี', 'crv'] },
  { brand: 'Honda', model: 'BR-V', type: 'car', aliases: ['บีอาร์วี', 'brv'] },
  { brand: 'Honda', model: 'Brio', type: 'car', aliases: ['บริโอ้', 'brio'] },

  // Isuzu
  { brand: 'Isuzu', model: 'D-Max', type: 'car', aliases: ['อีซูซุ', 'ดีแม็กซ์', 'dmax', 'กระบะ'] },
  { brand: 'Isuzu', model: 'MU-X', type: 'car', aliases: ['มิวเอ็กซ์', 'mux'] },

  // Mazda
  { brand: 'Mazda', model: 'Mazda 2', type: 'car', aliases: ['มาสด้า', 'มาสด้า2', 'mazda2'] },
  { brand: 'Mazda', model: 'Mazda 3', type: 'car', aliases: ['มาสด้า', 'มาสด้า3', 'mazda3'] },
  { brand: 'Mazda', model: 'CX-30', type: 'car', aliases: ['ซีเอ็กซ์30', 'cx30'] },
  { brand: 'Mazda', model: 'CX-3', type: 'car', aliases: ['ซีเอ็กซ์3', 'cx3'] },
  { brand: 'Mazda', model: 'BT-50', type: 'car', aliases: ['บีที50', 'bt50', 'กระบะ'] },

  // Nissan & Mitsubishi & Suzuki
  { brand: 'Nissan', model: 'Almera', type: 'car', aliases: ['นิสสัน', 'อัลเมร่า', 'almera'] },
  { brand: 'Nissan', model: 'Kicks e-POWER', type: 'car', aliases: ['คิกส์', 'kicks', 'นิสสัน'] },
  { brand: 'Nissan', model: 'Navara', type: 'car', aliases: ['นาวาร่า', 'navara', 'กระบะ'] },
  { brand: 'Nissan', model: 'March', type: 'car', aliases: ['มาร์ช', 'march'] },
  { brand: 'Mitsubishi', model: 'Xpander', type: 'car', aliases: ['เอ็กซ์แพนเดอร์', 'xpander'] },
  { brand: 'Mitsubishi', model: 'Mirage', type: 'car', aliases: ['มิราจ', 'mirage'] },
  { brand: 'Mitsubishi', model: 'Attrage', type: 'car', aliases: ['แอททราจ', 'attrage'] },
  { brand: 'Mitsubishi', model: 'Triton', type: 'car', aliases: ['ไทรทัน', 'triton', 'กระบะ'] },
  { brand: 'Suzuki', model: 'Swift', type: 'car', aliases: ['สวิฟต์', 'swift', 'ซูซูกิ'] },
  { brand: 'Suzuki', model: 'Celerio', type: 'car', aliases: ['เซเลริโอ้', 'celerio'] },
  { brand: 'Suzuki', model: 'Carry', type: 'car', aliases: ['แครี่', 'carry', 'กระบะเล็ก'] },

  // Ford & Chevrolet
  { brand: 'Ford', model: 'Ranger', type: 'car', aliases: ['ฟอร์ด', 'เรนเจอร์', 'ranger', 'กระบะ'] },
  { brand: 'Ford', model: 'Everest', type: 'car', aliases: ['ฟอร์ด', 'เอเวอเรสต์', 'everest'] },
  { brand: 'Chevrolet', model: 'Colorado', type: 'car', aliases: ['เชฟ', 'โคโลราโด', 'colorado'] },

  // BYD & GWM & NETA & Changan & AION (EV / Hybrid)
  { brand: 'BYD', model: 'Dolphin', type: 'car', aliases: ['ดอลฟิน', 'บีวายดี', 'byd'] },
  { brand: 'BYD', model: 'Atto 3', type: 'car', aliases: ['แอตโต้3', 'atto3', 'บีวายดี'] },
  { brand: 'BYD', model: 'Seal', type: 'car', aliases: ['ซีล', 'seal', 'บีวายดี'] },
  { brand: 'GWM', model: 'ORA Good Cat', type: 'car', aliases: ['โอร่า', 'กู๊ดแคท', 'ora', 'gwm'] },
  { brand: 'GWM', model: 'Haval H6', type: 'car', aliases: ['ฮาวาล', 'haval', 'h6'] },
  { brand: 'GWM', model: 'Haval Jolion', type: 'car', aliases: ['โจไลออน', 'jolion'] },
  { brand: 'NETA', model: 'NETA V-II', type: 'car', aliases: ['เนต้า', 'neta', 'neta v'] },
  { brand: 'NETA', model: 'NETA X', type: 'car', aliases: ['เนต้า', 'neta x'] },
  { brand: 'Changan', model: 'Deepal S07', type: 'car', aliases: ['ดีพอล', 'deepal', 'ฉางอัน'] },
  { brand: 'Changan', model: 'Deepal L07', type: 'car', aliases: ['ดีพอล', 'deepal', 'ฉางอัน'] },
  { brand: 'Changan', model: 'Lumin', type: 'car', aliases: ['ลูมิน', 'lumin', 'ฉางอัน'] },
  { brand: 'AION', model: 'Y Plus', type: 'car', aliases: ['ไอออน', 'aion'] },
  { brand: 'MG', model: 'MG4 EV', type: 'car', aliases: ['เอ็มจี', 'mg4', 'ev'] },
  { brand: 'MG', model: 'MG5', type: 'car', aliases: ['เอ็มจี', 'mg5'] },
  { brand: 'MG', model: 'MG ZS', type: 'car', aliases: ['เอ็มจี', 'mg zs'] },

  // Tesla & Luxury / Van (Tesla, Hyundai, Kia, Volvo, Mercedes-Benz, BMW)
  { brand: 'Tesla', model: 'Model 3', type: 'car', aliases: ['เทสลา', 'tesla'] },
  { brand: 'Tesla', model: 'Model Y', type: 'car', aliases: ['เทสลา', 'tesla'] },
  { brand: 'Hyundai', model: 'Staria', type: 'car', aliases: ['ฮุนได', 'staria', 'รถตู้'] },
  { brand: 'Hyundai', model: 'H-1', type: 'car', aliases: ['ฮุนได', 'h1', 'รถตู้'] },
  { brand: 'Kia', model: 'Carnival', type: 'car', aliases: ['เกีย', 'carnival', 'รถตู้'] },
  { brand: 'Volvo', model: 'EX30 EV', type: 'car', aliases: ['วอลโว่', 'volvo'] },
  { brand: 'Mercedes-Benz', model: 'C-Class', type: 'car', aliases: ['เบนซ์', 'benz'] },
  { brand: 'BMW', model: '3 Series', type: 'car', aliases: ['บีเอ็ม', 'bmw'] },

  // ตัวเลือกทั่วไป / อื่นๆ
  { brand: 'อื่นๆ', model: 'รถยนต์ยี่ห้ออื่นๆ (ระบุเอง)', type: 'car', aliases: ['อื่นๆ', 'อื่น', 'other', 'custom', 'คัสตอม', 'รถตู้', 'กระบะแต่ง', 'รถโบราณ'] },
];

export interface ColorOption {
  name: string;
  hex: string;
  border?: string;
}

export const STANDARD_COLORS: ColorOption[] = [
  { name: 'ขาว', hex: '#FFFFFF', border: '#CBD5E1' },
  { name: 'ดำ', hex: '#0F172A', border: '#0F172A' },
  { name: 'เทา/บรอนซ์เงิน', hex: '#94A3B8', border: '#94A3B8' },
  { name: 'แดง', hex: '#EF4444', border: '#EF4444' },
  { name: 'น้ำเงิน', hex: '#2563EB', border: '#2563EB' },
  { name: 'ฟ้า', hex: '#0EA5E9', border: '#0EA5E9' },
  { name: 'เขียว', hex: '#10B981', border: '#10B981' },
  { name: 'เหลือง', hex: '#FACC15', border: '#CA8A04' },
  { name: 'ส้ม', hex: '#F97316', border: '#EA580C' },
  { name: 'ขาว-แดง', hex: '#F87171', border: '#EF4444' },
  { name: 'ดำ-แดง', hex: '#7F1D1D', border: '#0F172A' },
  { name: 'น้ำเงิน-ดำ', hex: '#1E3A8A', border: '#0F172A' },
];

export interface VehicleSelectAutocompleteProps {
  vehicleType: 'motorcycle' | 'car';
  value: string;
  onChange: (fullTitle: string, details: { brand: string; model: string; color: string }) => void;
  label?: string;
  placeholder?: string;
  required?: boolean;
}

export const VehicleSelectAutocomplete: React.FC<VehicleSelectAutocompleteProps> = ({
  vehicleType,
  value,
  onChange,
  label,
  placeholder,
  required = false,
}) => {
  // Parse incoming value into brandModel and color if existing
  const parseInitialValue = (val: string) => {
    const colorMatch = val.match(/\(สี([^)]+)\)/);
    const color = colorMatch ? colorMatch[1].trim() : '';
    const brandModel = val.replace(/\(สี[^)]+\)/, '').trim();
    return { brandModel, color };
  };

  const initialParsed = parseInitialValue(value || '');
  const initialIsCustom =
    Boolean(initialParsed.color) &&
    !STANDARD_COLORS.some((c) => c.name === initialParsed.color);
  const [inputText, setInputText] = useState(initialParsed.brandModel);
  const [selectedColor, setSelectedColor] = useState(initialParsed.color || 'ขาว');
  const [customColor, setCustomColor] = useState(initialIsCustom ? initialParsed.color : '');
  const [isCustomColorMode, setIsCustomColorMode] = useState(initialIsCustom);
  const [showDropdown, setShowDropdown] = useState(false);
  const [showColorDropdown, setShowColorDropdown] = useState(false);

  const selectedColorOption = useMemo(
    () => STANDARD_COLORS.find((c) => c.name === selectedColor),
    [selectedColor]
  );

  // Sync state if value changes externally
  useEffect(() => {
    if (value) {
      const parsed = parseInitialValue(value);
      if (parsed.brandModel && parsed.brandModel !== inputText) {
        setInputText(parsed.brandModel);
      }
      if (parsed.color && parsed.color !== selectedColor) {
        setSelectedColor(parsed.color);
        const isStd = STANDARD_COLORS.some((c) => c.name === parsed.color);
        if (!isStd) {
          setCustomColor(parsed.color);
          setIsCustomColorMode(true);
        }
      }
    }
  }, [value]);

  const dataset = vehicleType === 'car' ? POPULAR_CARS : POPULAR_MOTORCYCLES;

  // Filter matching suggestions
  const suggestions = useMemo(() => {
    const query = inputText.trim().toLowerCase();
    if (!query) {
      // Show top 6 popular models as initial choices
      return dataset.slice(0, 6);
    }

    return dataset.filter((item) => {
      const full = `${item.brand} ${item.model}`.toLowerCase();
      if (full.includes(query)) return true;
      if (item.brand.toLowerCase().includes(query)) return true;
      if (item.model.toLowerCase().includes(query)) return true;
      if (item.aliases?.some((a) => a.toLowerCase().includes(query))) return true;
      return false;
    });
  }, [inputText, dataset]);

  // Combine and emit full vehicle string
  const emitChange = (bmText: string, colorStr: string) => {
    const trimmedBM = bmText.trim();
    if (!trimmedBM) {
      onChange('', { brand: '', model: '', color: colorStr });
      return;
    }
    const colorFinal = colorStr.trim() ? ` (สี${colorStr.trim()})` : '';
    const full = `${trimmedBM}${colorFinal}`;

    // Extract brand (first word) and model (rest)
    const parts = trimmedBM.split(' ');
    const brand = parts[0] || '';
    const model = parts.slice(1).join(' ') || brand;

    onChange(full, { brand, model, color: colorStr.trim() });
  };

  const handleSelectOption = (item: VehicleOption) => {
    const bm = `${item.brand} ${item.model}`;
    setInputText(bm);
    setShowDropdown(false);
    emitChange(bm, selectedColor);
  };

  const handleTextChange = (text: string) => {
    setInputText(text);
    setShowDropdown(true);
    emitChange(text, selectedColor);
  };

  const handleSelectColor = (colorName: string) => {
    setSelectedColor(colorName);
    setIsCustomColorMode(false);
    setShowColorDropdown(false);
    emitChange(inputText, colorName);
  };

  const handleOpenCustomColor = () => {
    setIsCustomColorMode(true);
    setShowColorDropdown(false);
    setShowDropdown(false);
  };

  const handleCustomColorChange = (text: string) => {
    setCustomColor(text);
    setSelectedColor(text);
    emitChange(inputText, text);
  };

  return (
    <View style={styles.container}>
      {/* Label */}
      <View style={styles.labelRow}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <TabIcon
            name={vehicleType === 'car' ? 'car' : 'scooter'}
            color="#0F172A"
            size={16}
          />
          <Text style={styles.label}>
            {label || (vehicleType === 'car' ? 'ยี่ห้อ / รุ่นรถยนต์' : 'ยี่ห้อ / รุ่นรถจักรยานยนต์')}
            {required && <Text style={{ color: '#EF4444' }}> *</Text>}
          </Text>
        </View>
        <Text style={styles.subHint}>
          {vehicleType === 'car' ? 'เช่น Toyota Yaris Ativ' : 'เช่น Honda Wave 125i'}
        </Text>
      </View>

      {/* Main Search Autocomplete Input */}
      <View style={styles.inputWrapper}>
        <TextInput
          style={styles.input}
          placeholder={placeholder || (vehicleType === 'car' ? 'พิมพ์ตัวแรก เช่น Yaris, City, D-Max...' : 'พิมพ์ตัวแรก เช่น Wave, Click, Scoopy, Filano...')}
          placeholderTextColor="#94A3B8"
          value={inputText}
          onChangeText={handleTextChange}
          onFocus={() => {
            setShowDropdown(true);
            setShowColorDropdown(false);
          }}
        />
        {inputText.length > 0 && (
          <TouchableOpacity
            style={styles.clearBtn}
            onPress={() => {
              setInputText('');
              setShowDropdown(true);
              emitChange('', selectedColor);
            }}
          >
            <TabIcon name="close" color="#94A3B8" size={16} />
          </TouchableOpacity>
        )}
      </View>

      {/* Instant Dropdown Suggestions */}
      {showDropdown && suggestions.length > 0 && (
        <View style={styles.dropdownBox}>
          <View style={styles.dropdownHeader}>
            <Text style={styles.dropdownHeaderText}>
              {inputText.trim()
                ? `ผลการค้นหา (${suggestions.length} รุ่นตรงกัน - แตะเพื่อเลือก):`
                : `รุ่นยอดนิยมที่ไรเดอร์ใช้มากที่สุด (แตะเลือกได้ทันที):`}
            </Text>
            <TouchableOpacity onPress={() => setShowDropdown(false)}>
              <Text style={styles.dropdownCloseText}>ปิด</Text>
            </TouchableOpacity>
          </View>
          <ScrollView
            style={styles.dropdownList}
            nestedScrollEnabled={true}
            keyboardShouldPersistTaps="handled"
          >
            {suggestions.map((item, idx) => {
              const isSelected = inputText.trim().toLowerCase() === `${item.brand} ${item.model}`.toLowerCase();
              return (
                <TouchableOpacity
                  key={`${item.brand}-${item.model}-${idx}`}
                  style={[styles.dropdownItem, isSelected && styles.dropdownItemSelected]}
                  onPress={() => handleSelectOption(item)}
                  activeOpacity={0.7}
                >
                  <View style={styles.itemIconBadge}>
                    <TabIcon
                      name={item.type === 'car' ? 'car' : 'scooter'}
                      color={isSelected ? '#0F172A' : '#475569'}
                      size={15}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, isSelected && styles.itemTitleSelected]}>
                      {item.brand} <Text style={{ fontWeight: '800' }}>{item.model}</Text>
                    </Text>
                    {item.aliases && item.aliases.length > 0 && (
                      <Text style={styles.itemAlias} numberOfLines={1}>
                        คำค้น: {item.aliases.join(', ')}
                      </Text>
                    )}
                  </View>
                  <Text style={styles.selectArrowText}>เลือก →</Text>
                </TouchableOpacity>
              );
            })}

            {/* Always available custom / other option */}
            <TouchableOpacity
              style={[styles.dropdownItem, { backgroundColor: '#FEF9C3', borderColor: '#EAB308', marginTop: 4 }]}
              onPress={() => {
                setShowDropdown(false);
                if (!inputText.trim()) {
                  const fallback = vehicleType === 'car' ? 'รถยนต์รุ่นอื่นๆ (ระบุเอง)' : 'รถมอเตอร์ไซค์รุ่นอื่นๆ (ระบุเอง)';
                  setInputText(fallback);
                  emitChange(fallback, selectedColor);
                }
              }}
              activeOpacity={0.7}
            >
              <View style={[styles.itemIconBadge, { backgroundColor: '#FDE047' }]}>
                <Text style={{ fontSize: 13 }}>➕</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.itemTitle, { color: '#854D0E', fontWeight: '800' }]}>
                  {inputText.trim() ? `ใช้ชื่อ "${inputText.trim()}" (ระบุเอง)` : '➕ ยี่ห้อ/รุ่นอื่นๆ (แตะเพื่อพิมพ์เองอิสระ)'}
                </Text>
                <Text style={[styles.itemAlias, { color: '#A16207' }]}>
                  รองรับรถทุกยี่ห้อ รถคัสตอม ดัดแปลง รถไฟฟ้า EV หรือรถนำเข้า
                </Text>
              </View>
              <Text style={[styles.selectArrowText, { color: '#854D0E', fontWeight: '800' }]}>พิมพ์เอง →</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      )}

      {/* Color Dropdown Section */}
      <View style={styles.colorSection}>
        <View style={styles.colorHeader}>
          <Text style={styles.colorLabel}>
            สีรถ{required && <Text style={{ color: '#EF4444' }}> *</Text>}
          </Text>
          {isCustomColorMode && (
            <TouchableOpacity
              onPress={() => {
                setIsCustomColorMode(false);
                setShowColorDropdown(true);
              }}
              style={styles.customColorToggle}
            >
              <Text style={styles.customColorToggleText}>← เลือกจากรายการสี</Text>
            </TouchableOpacity>
          )}
        </View>

        {!isCustomColorMode ? (
          <>
            <TouchableOpacity
              style={[
                styles.colorDropdownTrigger,
                showColorDropdown && styles.colorDropdownTriggerOpen,
              ]}
              onPress={() => {
                setShowDropdown(false);
                setShowColorDropdown((prev) => !prev);
              }}
              activeOpacity={0.8}
            >
              <View style={styles.colorTriggerLeft}>
                <View
                  style={[
                    styles.colorDot,
                    {
                      backgroundColor: selectedColorOption?.hex || '#FDE047',
                      borderColor: selectedColorOption?.border || '#CA8A04',
                    },
                  ]}
                />
                <Text style={styles.colorTriggerText} numberOfLines={1}>
                  {selectedColor || 'เลือกสีรถ...'}
                </Text>
              </View>
              <Text style={styles.colorChevron}>{showColorDropdown ? '▴' : '▾'}</Text>
            </TouchableOpacity>

            {showColorDropdown && (
              <View style={styles.colorDropdownBox}>
                <View style={styles.dropdownHeader}>
                  <Text style={styles.dropdownHeaderText}>
                    เลือกสีรถมาตรฐาน ({STANDARD_COLORS.length} สี):
                  </Text>
                  <TouchableOpacity onPress={() => setShowColorDropdown(false)}>
                    <Text style={styles.dropdownCloseText}>ปิด</Text>
                  </TouchableOpacity>
                </View>

                <ScrollView
                  style={styles.colorDropdownList}
                  nestedScrollEnabled={true}
                  keyboardShouldPersistTaps="handled"
                >
                  {STANDARD_COLORS.map((c) => {
                    const isColorActive = selectedColor === c.name;
                    return (
                      <TouchableOpacity
                        key={c.name}
                        style={[
                          styles.colorDropdownItem,
                          isColorActive && styles.colorDropdownItemSelected,
                        ]}
                        onPress={() => handleSelectColor(c.name)}
                        activeOpacity={0.75}
                      >
                        <View style={styles.colorTriggerLeft}>
                          <View
                            style={[
                              styles.colorDot,
                              { backgroundColor: c.hex, borderColor: c.border || '#CBD5E1' },
                            ]}
                          />
                          <Text
                            style={[
                              styles.colorDropdownText,
                              isColorActive && styles.colorDropdownTextSelected,
                            ]}
                          >
                            {c.name}
                          </Text>
                        </View>
                        {isColorActive && <TabIcon name="check" color="#B45309" size={16} />}
                      </TouchableOpacity>
                    );
                  })}

                  <TouchableOpacity
                    style={[
                      styles.colorDropdownItem,
                      { backgroundColor: '#FEF9C3', borderBottomWidth: 0 },
                    ]}
                    onPress={handleOpenCustomColor}
                    activeOpacity={0.75}
                  >
                    <View style={styles.colorTriggerLeft}>
                      <View
                        style={[
                          styles.colorDot,
                          { backgroundColor: '#FDE047', borderColor: '#CA8A04' },
                        ]}
                      />
                      <Text style={[styles.colorDropdownText, { color: '#854D0E', fontWeight: '800' }]}>
                        + ระบุสีอื่นเอง (พิมพ์เอง)
                      </Text>
                    </View>
                    <Text style={[styles.selectArrowText, { color: '#854D0E', fontWeight: '800' }]}>
                      พิมพ์เอง →
                    </Text>
                  </TouchableOpacity>
                </ScrollView>
              </View>
            )}
          </>
        ) : (
          <View style={styles.customColorRow}>
            <TextInput
              style={styles.customColorInput}
              placeholder="พิมพ์สีของรถ เช่น ม่วงด้าน, บรอนซ์ทอง, เขียวขี้ม้า..."
              placeholderTextColor="#94A3B8"
              value={customColor}
              onChangeText={handleCustomColorChange}
              autoFocus
            />
          </View>
        )}
      </View>

      {/* Live Preview Format Badge */}
      {inputText.trim().length > 0 && (
        <View style={styles.previewBadge}>
          <TabIcon name="check" color="#059669" size={15} />
          <Text style={styles.previewBadgeText}>
            รูปแบบแสดงผลให้ลูกค้าเห็น: <Text style={{ fontWeight: '800', color: '#0F172A' }}>{inputText.trim()}{selectedColor ? ` (สี${selectedColor})` : ''}</Text>
          </Text>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginBottom: 16,
  },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  label: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  subHint: {
    fontSize: 11.5,
    color: '#64748B',
  },
  inputWrapper: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
  },
  input: {
    flex: 1,
    height: 48,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 14.5,
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
    fontWeight: '600',
  },
  clearBtn: {
    position: 'absolute',
    right: 12,
    padding: 6,
  },
  dropdownBox: {
    marginTop: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
    maxHeight: 220,
    overflow: 'hidden',
  },
  dropdownHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  dropdownHeaderText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#64748B',
  },
  dropdownCloseText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#2563EB',
  },
  dropdownList: {
    maxHeight: 180,
  },
  dropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    gap: 10,
  },
  dropdownItemSelected: {
    backgroundColor: '#FEF3C7',
  },
  itemIconBadge: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemTitle: {
    fontSize: 14,
    color: '#1E293B',
  },
  itemTitleSelected: {
    color: '#92400E',
    fontWeight: '800',
  },
  itemAlias: {
    fontSize: 10.5,
    color: '#94A3B8',
    marginTop: 1,
  },
  selectArrowText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#059669',
  },
  colorSection: {
    marginTop: 10,
  },
  colorHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  colorLabel: {
    fontSize: 13,
    color: '#0F172A',
    fontWeight: '700',
  },
  customColorToggle: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  customColorToggleText: {
    fontSize: 12,
    color: '#2563EB',
    fontWeight: '700',
  },
  colorDropdownTrigger: {
    height: 46,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  colorDropdownTriggerOpen: {
    borderColor: '#D97706',
    backgroundColor: '#FFFBEB',
  },
  colorTriggerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  colorTriggerText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  colorChevron: {
    fontSize: 14,
    color: '#64748B',
    fontWeight: '700',
    marginLeft: 8,
  },
  colorDropdownBox: {
    marginTop: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
    maxHeight: 240,
    overflow: 'hidden',
  },
  colorDropdownList: {
    maxHeight: 200,
  },
  colorDropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  colorDropdownItemSelected: {
    backgroundColor: '#FEF3C7',
  },
  colorDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1.2,
  },
  colorDropdownText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1E293B',
  },
  colorDropdownTextSelected: {
    color: '#92400E',
    fontWeight: '800',
  },
  customColorRow: {
    marginTop: 2,
  },
  customColorInput: {
    height: 46,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 14,
    color: '#0F172A',
    fontWeight: '600',
  },
  previewBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginTop: 8,
  },
  previewBadgeText: {
    fontSize: 12,
    color: '#065F46',
    flex: 1,
  },
});
