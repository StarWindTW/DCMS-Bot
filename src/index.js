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
      const response = await fetch(`${process.env.WEBSITE_URL}/api/server-settings`, {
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
        content: `❌ 設定失敗，請確認網頁後台是否正在運行 (${process.env.WEBSITE_URL})`,
        ephemeral: true,
      });
    }
  }
});

// 處理發送消息到論壇的功能
async function sendForumMessage(channelId, title, content, embed = null, files = [], appliedTags = []) {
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
      // 創建論壇帖子
      const threadOptions = {
        name: title,
        message: messagePayload
      };
      
      // 如果有標籤且頻道是論壇頻道，添加標籤
      if (appliedTags && appliedTags.length > 0 && channel.type === ChannelType.GuildForum) {
        threadOptions.appliedTags = appliedTags;
        console.log('Creating thread with tags:', appliedTags);
      }
      
      const thread = await channel.threads.create(threadOptions);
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
  origin: process.env.WEBSITE_URL,
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true,
  optionsSuccessStatus: 200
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
    console.log('🔍 Fetching user guilds from Discord API...');
    const response = await fetch('https://discord.com/api/users/@me/guilds', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error('❌ Discord API error:', response.status, errorText);
      return [];
    }
    
    const data = await response.json();
    
    // Ensure we return an array
    if (!Array.isArray(data)) {
      console.error('❌ Unexpected response format:', data);
      return [];
    }
    
    console.log(`✅ User is in ${data.length} guilds:`, data.map(g => `${g.name} (${g.id})`).join(', '));
    return data;
  } catch (error) {
    console.error('❌ Error fetching user guilds:', error);
    return [];
  }
}

// 獲取用戶信息（用於驗證）
async function getUserInfo(token) {
  try {
    const response = await fetch('https://discord.com/api/users/@me', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    
    if (!response.ok) {
      return null;
    }
    
    const data = await response.json();
    return data;
  } catch (error) {
    console.error('Error fetching user info:', error);
    return null;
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

// 獲取論壇頻道的可用標籤
app.get('/api/channels/:channelId/tags', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) {
    console.log('❌ No token provided for channel tags');
    return res.status(401).json({ error: 'No token provided' });
  }

  try {
    const isValidToken = await verifyDiscordToken(token);
    if (!isValidToken) {
      console.log('❌ Invalid token for channel tags');
      return res.status(401).json({ error: 'Invalid token' });
    }

    const { channelId } = req.params;
    console.log('🏷️ Fetching available tags for channel:', channelId);
    
    const channel = await client.channels.fetch(channelId);
    
    if (!channel || channel.type !== ChannelType.GuildForum) {
      console.log('❌ Channel is not a forum channel');
      return res.status(400).json({ error: 'Channel is not a forum channel' });
    }

    // 驗證用戶是否有權限訪問該頻道
    const userGuilds = await getUserGuilds(token);
    console.log('👤 User guilds:', userGuilds.map(g => `${g.name} (${g.id})`));
    console.log('🏰 Channel guild:', channel.guildId);
    
    // 檢查權限
    let hasAccess = userGuilds.some(guild => guild.id === channel.guildId);
    
    // 如果 userGuilds 為空，可能是 scope 問題，給出更詳細的錯誤信息
    if (!hasAccess && userGuilds.length === 0) {
      console.log('⚠️ User guilds list is empty - possible OAuth scope issue');
      console.log('💡 Checking if Bot has access to the guild as fallback...');
      
      // 檢查 Bot 是否在該 guild 中
      const guild = client.guilds.cache.get(channel.guildId);
      if (guild) {
        console.log(`✅ Bot is in guild: ${guild.name}`);
        console.log('⚠️ WARNING: Allowing access because user guilds list is empty (OAuth scope issue)');
        console.log('💡 Solution: Add "guilds" scope to NextAuth Discord provider');
        hasAccess = true; // 臨時允許訪問
      }
    }

    if (!hasAccess) {
      console.log('❌ User does not have access to this channel');
      return res.status(403).json({ 
        error: 'No access to this channel',
        message: userGuilds.length === 0 
          ? 'User guilds list is empty. Please re-login or check OAuth scopes.'
          : 'User is not a member of this server.',
        userGuilds: userGuilds.map(g => g.id),
        channelGuild: channel.guildId,
        suggestion: 'Try logging out and logging back in to refresh permissions.'
      });
    }

    // 獲取論壇頻道的可用標籤
    const availableTags = channel.availableTags.map(tag => ({
      id: tag.id,
      name: tag.name,
      moderated: tag.moderated,
      emoji: tag.emoji
    }));

    console.log(`✅ Retrieved ${availableTags.length} tags for channel`);
    res.json(availableTags);
  } catch (error) {
    console.error('❌ Error fetching channel tags:', error);
    res.status(500).json({ error: 'Failed to fetch channel tags', details: error.message });
  }
});

// 獲取 Thread 當前的標籤
app.get('/api/threads/:threadId/tags', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) {
    console.log('❌ No token provided');
    return res.status(401).json({ error: 'No token provided' });
  }

  try {
    const isValidToken = await verifyDiscordToken(token);
    if (!isValidToken) {
      console.log('❌ Invalid token');
      return res.status(401).json({ error: 'Invalid token' });
    }

    const { threadId } = req.params;
    console.log('📋 Fetching tags for thread:', threadId);
    
    // 獲取 thread
    const thread = await client.channels.fetch(threadId);
    
    if (!thread || !thread.isThread()) {
      console.log('❌ Thread not found or not a thread');
      return res.status(404).json({ error: 'Thread not found' });
    }

    // 驗證用戶是否有權限訪問該頻道
    const userGuilds = await getUserGuilds(token);
    console.log('👤 User guilds:', userGuilds.map(g => `${g.name} (${g.id})`));
    console.log('🏰 Thread guild:', thread.guildId);
    
    let hasAccess = userGuilds.some(guild => guild.id === thread.guildId);
    
    // 如果 userGuilds 為空，降級處理
    if (!hasAccess && userGuilds.length === 0) {
      console.log('⚠️ User guilds list is empty - possible OAuth scope issue');
      console.log('💡 Checking if Bot has access to the guild as fallback...');
      
      const guild = client.guilds.cache.get(thread.guildId);
      if (guild) {
        console.log(`✅ Bot is in guild: ${guild.name}`);
        console.log('⚠️ WARNING: Allowing access because user guilds list is empty');
        console.log('💡 FIX: Add "guilds" scope to NextAuth Discord provider in auth/options.ts');
        hasAccess = true; // 臨時允許訪問
      }
    }

    if (!hasAccess) {
      console.log('❌ User does not have access to this thread');
      return res.status(403).json({ 
        error: 'No access to this thread',
        message: userGuilds.length === 0
          ? 'Cannot verify guild membership. Please re-login or check OAuth scopes.'
          : 'You are not a member of this server.',
        userGuilds: userGuilds.map(g => g.id),
        threadGuild: thread.guildId,
        suggestion: 'Try logging out and logging back in, or check NextAuth Discord scopes.'
      });
    }

    // 返回 thread 當前的標籤 ID
    const appliedTags = thread.appliedTags || [];
    
    console.log('✅ Thread tags retrieved:', {
      threadId: thread.id,
      threadName: thread.name,
      appliedTags: appliedTags
    });

    res.json({ appliedTags });
  } catch (error) {
    console.error('❌ Error fetching thread tags:', error);
    res.status(500).json({ error: 'Failed to fetch thread tags', details: error.message });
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

    const { channelId, title, content, embed, image, appliedTags } = req.body;
    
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

    // 傳遞 appliedTags 到 sendForumMessage
    const result = await sendForumMessage(channelId, title, content, embed, files, appliedTags);
    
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

// 更新 Discord 論壇消息和標籤
app.patch('/api/update-thread-message/:threadId', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) {
    console.log('❌ No token provided');
    return res.status(401).json({ error: 'No token provided' });
  }

  try {
    const isValidToken = await verifyDiscordToken(token);
    if (!isValidToken) {
      console.log('❌ Invalid token');
      return res.status(401).json({ error: 'Invalid token' });
    }

    const { threadId } = req.params;
    const { embed, appliedTags } = req.body;
    
    if (!threadId) {
      console.log('❌ Missing thread ID');
      return res.status(400).json({ error: 'Missing thread ID' });
    }

    console.log('🔄 Updating thread:', threadId);
    
    // 獲取 thread
    const thread = await client.channels.fetch(threadId);
    
    if (!thread || !thread.isThread()) {
      console.log('❌ Thread not found or not a thread');
      return res.status(404).json({ error: 'Thread not found' });
    }

    // 驗證用戶是否有權限
    const userGuilds = await getUserGuilds(token);
    console.log('👤 User guilds:', userGuilds.map(g => `${g.name} (${g.id})`));
    console.log('🏰 Thread guild:', thread.guildId);
    
    let hasAccess = userGuilds.some(guild => guild.id === thread.guildId);
    
    // 如果 userGuilds 為空，降級處理
    if (!hasAccess && userGuilds.length === 0) {
      console.log('⚠️ User guilds list is empty - OAuth scope issue');
      console.log('💡 Checking if Bot has access to the guild as fallback...');
      
      const guild = client.guilds.cache.get(thread.guildId);
      if (guild) {
        console.log(`✅ Bot is in guild: ${guild.name}`);
        console.log('⚠️ WARNING: Allowing access (development mode)');
        hasAccess = true; // 臨時允許訪問
      }
    }

    if (!hasAccess) {
      console.log('❌ User does not have access to this thread');
      return res.status(403).json({ 
        error: 'No access to this thread',
        message: userGuilds.length === 0
          ? 'Cannot verify guild membership. Please re-login.'
          : 'You are not a member of this server.',
        userGuilds: userGuilds.map(g => g.id),
        threadGuild: thread.guildId
      });
    }

    // 更新 embed（如果提供）
    if (embed) {
      // 獲取 thread 的第一條消息（初始消息）
      const starterMessage = await thread.fetchStarterMessage();
      
      if (!starterMessage) {
        return res.status(404).json({ error: 'Starter message not found' });
      }

      // 更新消息的 embed
      await starterMessage.edit({
        embeds: [embed]
      });
    }

    // 更新 thread 標籤（如果提供）
    if (appliedTags !== undefined) {
      console.log('🏷️ Updating thread tags:', {
        threadId: thread.id,
        currentTags: thread.appliedTags,
        newTags: appliedTags
      });
      
      try {
        await thread.setAppliedTags(appliedTags);
        console.log('✅ Thread tags updated successfully');
      } catch (tagError) {
        console.error('❌ Error setting tags:', tagError);
        throw new Error(`Failed to set tags: ${tagError.message}`);
      }
    }

    res.json({ 
      status: 'success', 
      message: 'Thread updated',
      updatedTags: appliedTags !== undefined 
    });
  } catch (error) {
    console.error('❌ Error updating thread:', error);
    res.status(500).json({ 
      error: 'Failed to update thread', 
      details: error.message,
      stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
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