const fs = require('fs');
const path = require('path');

// VStart5数据解码工具
// 数据格式：每个字符由两个字符编码

function decodeVStartChar(c1, c2) {
  // VStart5使用简单的替换密码
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const idx1 = chars.indexOf(c1);
  const idx2 = chars.indexOf(c2);
  if (idx1 === -1 || idx2 === -1) return '?';
  return String.fromCharCode((idx1 * 64 + idx2) >> 2);
}

function decodeVStartString(encoded) {
  if (!encoded || encoded.length < 2) return '';
  let result = '';
  for (let i = 0; i < encoded.length - 1; i += 2) {
    result += decodeVStartChar(encoded[i], encoded[i + 1]);
  }
  return result;
}

// 读取并解析VStart5数据文件
function parseVStartFile(filePath) {
  const data = fs.readFileSync(filePath);
  const decoder = new TextDecoder('gbk');
  const content = decoder.decode(data);
  const lines = content.split('\r\n');

  const header = lines[0]; // VStart50,日期,版本,版本号
  const key = lines[1];    // 加密密钥

  const items = [];
  for (let i = 2; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('+')) continue;

    const parts = line.split(',');
    if (parts.length >= 3) {
      items.push({
        id: parts[0],
        name: parts[1],
        target: parts[2],
        icon: parts[3] || '',
        args: parts[4] || '',
        runType: parts[5] || '',
        other: parts[6] || ''
      });
    }
  }

  return { header, key, items };
}

// 主程序
const userDir = 'D:/Program Files (x86)/VStart/User50';

// 读取分组索引
const indexData = fs.readFileSync(path.join(userDir, 'index.vsi'));
const indexDecoder = new TextDecoder('gbk');
const indexContent = indexDecoder.decode(indexData);
const groups = indexContent.trim().split('\r\n').map(line => {
  const [name, tag] = line.split('|#');
  return { name: name.trim(), tag: tag?.trim() || '' };
}).filter(g => g.name);

console.log('=== VStart5 数据分析 ===\n');
console.log('分组列表:');
groups.forEach((g, i) => {
  console.log(`  ${i + 1}. ${g.name} [${g.tag}]`);
});

console.log('\n=== 各分组数据 ===\n');

// 读取各分组数据
const vstFiles = fs.readdirSync(userDir).filter(f => f.endsWith('.vst'));
vstFiles.forEach(file => {
  const groupName = file.replace('.vst', '');
  console.log(`\n--- ${groupName} ---`);

  try {
    const data = parseVStartFile(path.join(userDir, file));
    console.log(`数据条数: ${data.items.length}`);

    // 显示前3条原始数据
    data.items.slice(0, 3).forEach((item, i) => {
      console.log(`\n  [${i + 1}] 原始数据:`);
      console.log(`    ID: ${item.id}`);
      console.log(`    名称(编码): ${item.name.substring(0, 50)}...`);
      console.log(`    目标(编码): ${item.target.substring(0, 50)}...`);
    });
  } catch (e) {
    console.log(`  读取错误: ${e.message}`);
  }
});
