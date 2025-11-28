// 快速测试 Bot CORS 配置的脚本
// 运行方式: node test-cors.js

const http = require('http');

const testEndpoints = [
  {
    method: 'OPTIONS',
    path: '/api/servers',
    description: 'CORS Preflight 测试'
  },
  {
    method: 'GET',
    path: '/api/servers',
    description: 'GET 请求测试'
  }
];

function testCORS(method, path, description) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'localhost',
      port: 3001,
      path: path,
      method: method,
      headers: {
        'Origin': 'http://localhost:3000',
        'Access-Control-Request-Method': 'PATCH',
        'Access-Control-Request-Headers': 'content-type,authorization'
      }
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        const result = {
          method,
          path,
          description,
          status: res.statusCode,
          headers: res.headers,
          success: res.statusCode < 400
        };
        resolve(result);
      });
    });

    req.on('error', (error) => {
      reject({ method, path, description, error: error.message });
    });

    req.end();
  });
}

async function runTests() {
  console.log('🧪 测试 Bot CORS 配置...\n');
  console.log('确保 Bot 正在运行在 http://localhost:3001\n');

  for (const test of testEndpoints) {
    try {
      const result = await testCORS(test.method, test.path, test.description);
      
      if (result.success) {
        console.log(`✅ ${test.description}`);
        console.log(`   ${test.method} ${test.path} → ${result.status}`);
        
        // 检查关键的 CORS 头
        if (result.headers['access-control-allow-origin']) {
          console.log(`   ✓ Access-Control-Allow-Origin: ${result.headers['access-control-allow-origin']}`);
        }
        if (result.headers['access-control-allow-methods']) {
          console.log(`   ✓ Access-Control-Allow-Methods: ${result.headers['access-control-allow-methods']}`);
        }
        if (result.headers['access-control-allow-headers']) {
          console.log(`   ✓ Access-Control-Allow-Headers: ${result.headers['access-control-allow-headers']}`);
        }
      } else {
        console.log(`❌ ${test.description}`);
        console.log(`   ${test.method} ${test.path} → ${result.status}`);
      }
      console.log('');
    } catch (error) {
      console.log(`❌ ${error.description}`);
      console.log(`   Error: ${error.error}`);
      console.log('');
    }
  }

  console.log('📋 CORS 配置检查完成！\n');
  console.log('如果看到 ✅，说明 CORS 配置正确。');
  console.log('如果看到 ❌，请检查 Bot/src/index.js 中的 CORS 配置。');
}

// 运行测试
runTests().catch(console.error);

