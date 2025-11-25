require('dotenv').config();
const { Client, GatewayIntentBits, ChannelType, REST, Routes, SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const express = require('express');
const cors = require('cors');
const fetch = require('node-fetch');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.DirectMessages,
  ]
});

client.once('ready', async () => {
  console.log(`Logged in as ${client.user.tag}!`);
  
  // 註冊斜線指令
  await registerCommands();
});

// 註冊斜線指令
async function registerCommands() {
  const commands = [
    new SlashCommandBuilder()
      .setName('setchannel')
      .setDescription('設定預設發送頻道')
      .addChannelOption(option =>
        option
          .setName('channel')
          .setDescription('選擇論壇頻道')
          .setRequired(true)
          .addChannelTypes(ChannelType.GuildForum)
      )
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
      .toJSON(),
  ];

  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

  try {
    console.log('開始註冊斜線指令...');
    console.log('Bot ID:', client.user.id);
    console.log('指令數量:', commands.length);
    
    const data = await rest.put(
      Routes.applicationCommands(client.user.id),
      { body: commands }
    );
    
    console.log(`✅ 成功註冊 ${data.length} 個斜線指令！`);
    console.log('已註冊的指令:', data.map(cmd => cmd.name).join(', '));
  } catch (error) {
    console.error('❌ 註冊斜線指令失敗:');
    console.error('錯誤詳情:', error);
    if (error.rawError) {
      console.error('API 錯誤:', JSON.stringify(error.rawError, null, 2));
    }
  }
}

// 處理斜線指令
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === 'setchannel') {
    const channel = interaction.options.getChannel('channel');
    const serverId = interaction.guildId;
    const userId = interaction.user.id;

    console.log(`📝 設定伺服器 ${serverId} 的預設頻道為 ${channel.id}`);

    try {
      // 調用前端 API 保存到 Supabase
      const response = await fetch(`http://localhost:3000/api/server-settings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          serverId,
          channelId: channel.id,
          updatedBy: userId,
        }),
      });

      if (response.ok) {
        const data = await response.json();
        console.log('✅ 設定已保存:', data);
        await interaction.reply({
          content: `✅ 已設定預設發送頻道為 <#${channel.id}>\n使用網頁後台時會自動選擇此頻道`,
          ephemeral: true,
        });
      } else {
        const errorText = await response.text();
        console.error('❌ 保存失敗:', response.status, errorText);
        throw new Error(`Failed to save settings: ${response.status}`);
      }
    } catch (error) {
      console.error('❌ 設定頻道錯誤:', error);
      await interaction.reply({
        content: '❌ 設定失敗，請確認網頁後台是否正在運行 (localhost:3000)',
        ephemeral: true,
      });
    }
  }
});

// 處理發送消息到論壇的功能
async function sendForumMessage(channelId, title, content, embed = null, files = []) {
  try {
    const channel = await client.channels.fetch(channelId);
    
    const messagePayload = {};
    if (content) {
      messagePayload.content = content;
    }
    if (embed) {
      messagePayload.embeds = [embed];
    }
    if (files && files.length > 0) {
      messagePayload.files = files;
    }
    
    let threadId;
    if (channel.isThread()) {
      await channel.send(messagePayload);
      threadId = channel.id;
    } else {
      const thread = await channel.threads.create({
        name: title,
        message: messagePayload
      });
      threadId = thread.id;
    }
    return { success: true, threadId };
  } catch (error) {
    console.error('Error sending forum message:', error);
    return { success: false, error: error.message };
  }
}

// API endpoint 處理
const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors({
  origin: 'http://localhost:3000',
  methods: ['GET', 'POST', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true
}));
app.use(express.json({ limit: '10mb' })); // Increase limit for images

// 驗證 Discord access token
async function verifyDiscordToken(token) {
  try {
    console.log('Verifying token:', token.substring(0, 10) + '...');
    const response = await fetch('https://discord.com/api/users/@me', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    
    if (!response.ok) {
      const data = await response.text();
      console.error('Discord API error:', {
        status: response.status,
        statusText: response.statusText,
        data: data
      });
      return false;
    }
    
    return true;
  } catch (error) {
    console.error('Error verifying token:', error);
    return false;
  }
}

// 獲取用戶的伺服器列表
async function getUserGuilds(token) {
  try {
    const response = await fetch('https://discord.com/api/users/@me/guilds', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    
    if (!response.ok) {
      console.error('Discord API error:', response.status, await response.text());
      return [];
    }
    
    const data = await response.json();
    
    // Ensure we return an array
    if (!Array.isArray(data)) {
      console.error('Unexpected response format:', data);
      return [];
    }
    
    return data;
  } catch (error) {
    console.error('Error fetching user guilds:', error);
    return [];
  }
}

// 獲取可用的伺服器列表
app.get('/api/servers', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) {
    return res.status(401).json({ error: 'No token provided' });
  }

  try {
    const isValidToken = await verifyDiscordToken(token);
    if (!isValidToken) {
      return res.status(401).json({ error: 'Invalid token' });
    }

    const userGuilds = await getUserGuilds(token);
    console.log(`User has ${userGuilds.length} guilds`);
    
    const botGuilds = client.guilds.cache;
    console.log(`Bot is in ${botGuilds.size} guilds`);
    
    // 只返回用戶和機器人都在的伺服器
    const availableGuilds = userGuilds
      .filter(guild => {
        const hasGuild = botGuilds.has(guild.id);
        if (!hasGuild) {
          console.log(`Guild ${guild.name} (${guild.id}) - Bot not present`);
        }
        return hasGuild;
      })
      .map(guild => {
        const botGuild = botGuilds.get(guild.id);
        return {
          id: guild.id,
          name: guild.name,
          icon: botGuild.iconURL()
        };
      });

    console.log(`Returning ${availableGuilds.length} available guilds`);
    res.json(availableGuilds);
  } catch (error) {
    console.error('Error fetching servers:', error);
    res.status(500).json({ error: 'Failed to fetch servers', details: error.message });
  }
});

// 獲取指定伺服器的頻道列表
app.get('/api/servers/:serverId/channels', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) {
    return res.status(401).json({ error: 'No token provided' });
  }

  try {
    const isValidToken = await verifyDiscordToken(token);
    if (!isValidToken) {
      return res.status(401).json({ error: 'Invalid token' });
    }

    const userGuilds = await getUserGuilds(token);
    const hasAccess = userGuilds.some(guild => guild.id === req.params.serverId);

    if (!hasAccess) {
      return res.status(403).json({ error: 'No access to this server' });
    }

    const server = client.guilds.cache.get(req.params.serverId);
    if (!server) {
      return res.status(404).json({ error: 'Server not found' });
    }

    const channels = server.channels.cache
      .filter(channel => 
        // 只顯示論壇頻道
        channel.type === ChannelType.GuildForum
      )
      .map(channel => ({
        id: channel.id,
        name: channel.name,
        type: channel.type,
        parent: channel.parent?.name || null
      }));

    res.json(channels);
  } catch (error) {
    console.error('Error fetching channels:', error);
    res.status(500).json({ error: 'Failed to fetch channels' });
  }
});

app.post('/api/server-settings', async (req, res) => {
  try {
    const { serverId, channelId, updatedBy } = req.body;

    if (!serverId || !channelId) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // 這裡應該調用 Supabase，但為了簡化，我們先返回成功
    // 前端會直接調用 Supabase API
    res.json({ 
      status: 'success',
      serverId,
      channelId,
      updatedBy,
      updatedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error saving server settings:', error);
    res.status(500).json({ error: 'Failed to save settings' });
  }
});

app.post('/api/send-forum-message', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) {
    return res.status(401).json({ error: 'No token provided' });
  }

  try {
    const isValidToken = await verifyDiscordToken(token);
    if (!isValidToken) {
      return res.status(401).json({ error: 'Invalid token' });
    }

    const { channelId, title, content, embed, image } = req.body;
    
    if (!channelId || !title || (!content && !embed)) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // 驗證用戶是否有權限訪問該頻道
    const channel = await client.channels.fetch(channelId);
    const userGuilds = await getUserGuilds(token);
    const hasAccess = userGuilds.some(guild => guild.id === channel.guildId);

    if (!hasAccess) {
      return res.status(403).json({ error: 'No access to this channel' });
    }

    const files = [];
    if (image) {
      try {
        // image is base64 string: "data:image/png;base64,..."
        const matches = image.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
        if (matches && matches.length === 3) {
          const buffer = Buffer.from(matches[2], 'base64');
          files.push({ attachment: buffer, name: 'chart.png' });
          
          // If embed exists, add the image to it
          if (embed) {
              embed.image = { url: 'attachment://chart.png' };
          }
        }
      } catch (e) {
        console.error('Error processing image:', e);
      }
    }

    const result = await sendForumMessage(channelId, title, content, embed, files);
    
    if (result.success) {
      res.json({ status: 'success', threadId: result.threadId });
    } else {
      res.status(500).json({ error: result.error || 'Failed to send message' });
    }
  } catch (error) {
    console.error('Error sending message:', error);
    res.status(500).json({ error: 'Failed to send message' });
  }
});

app.delete('/api/delete-thread/:threadId', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) {
    return res.status(401).json({ error: 'No token provided' });
  }

  try {
    const isValidToken = await verifyDiscordToken(token);
    if (!isValidToken) {
      return res.status(401).json({ error: 'Invalid token' });
    }

    const { threadId } = req.params;
    
    if (!threadId) {
      return res.status(400).json({ error: 'Missing thread ID' });
    }

    // 獲取 thread 並刪除
    const thread = await client.channels.fetch(threadId);
    
    if (!thread) {
      return res.status(404).json({ error: 'Thread not found' });
    }

    // 驗證用戶是否有權限
    const userGuilds = await getUserGuilds(token);
    const hasAccess = userGuilds.some(guild => guild.id === thread.guildId);

    if (!hasAccess) {
      return res.status(403).json({ error: 'No access to this thread' });
    }

    await thread.delete();
    res.json({ status: 'success' });
  } catch (error) {
    console.error('Error deleting thread:', error);
    res.status(500).json({ error: 'Failed to delete thread' });
  }
});

app.listen(PORT, () => {
  console.log(`API server running on port ${PORT}`);
});

client.login(process.env.DISCORD_TOKEN);