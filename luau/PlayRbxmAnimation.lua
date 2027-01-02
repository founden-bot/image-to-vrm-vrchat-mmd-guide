-- Place inside your imported Roblox character Model in Roblox Studio.
-- After inserting your .rbxm file via Right-click Workspace > Insert from File,
-- publish each KeyframeSequence to Roblox and paste its rbxassetid below.

local model = script.Parent
local controller = model:FindFirstChildOfClass("Humanoid")
	or model:FindFirstChildOfClass("AnimationController")

if not controller then
	controller = Instance.new("AnimationController")
	controller.Parent = model
end

local animator = controller:FindFirstChildOfClass("Animator")
if not animator then
	animator = Instance.new("Animator")
	animator.Parent = controller
end

local anim = Instance.new("Animation")
anim.AnimationId = "rbxassetid://YOUR_PUBLISHED_RBXM_ID"

local track = animator:LoadAnimation(anim)
track.Priority = Enum.AnimationPriority.Action
track.Looped = true
track:Play()
