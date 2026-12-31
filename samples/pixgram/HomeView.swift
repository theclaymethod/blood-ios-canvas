import SwiftUI

struct HomeView: View {
    @EnvironmentObject var store: AppStore

    var body: some View {
        VStack(spacing: 0) {
            HomeHeader()
            ScrollView(showsIndicators: false) {
                LazyVStack(spacing: 0) {
                    StoriesRow()
                    Divider()
                    ForEach(store.drafts, id: \.self) { caption in
                        DraftCard(caption: caption)
                    }
                    ForEach(store.posts) { post in
                        PostCard(post: post)
                    }
                }
                .padding(.bottom, 84)
            }
        }
    }
}

struct HomeHeader: View {
    @EnvironmentObject var store: AppStore

    var body: some View {
        HStack(spacing: 18) {
            PixgramWordmark()
            Spacer()
            Button {
                store.selectTab(.activity)
            } label: {
                Image(systemName: "heart")
            }
            .accessibilityLabel("Activity")
            Button {
                store.selectTab(.activity)
            } label: {
                Image(systemName: "paperplane")
                    .overlay(alignment: .topTrailing) {
                        Text("2")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundColor(.white)
                            .frame(width: 17, height: 17)
                            .background(Color.pink)
                            .clipShape(Circle())
                            .offset(x: 8, y: -7)
                    }
            }
            .accessibilityLabel("Messages, 2 unread")
        }
        .font(.system(size: 22))
        .buttonStyle(.plain)
        .foregroundColor(.primary)
        .padding(.leading, 16)
        .padding(.trailing, 20)
        .padding(.vertical, 6)
    }
}

struct PixgramWordmark: View {
    var body: some View {
        HStack(spacing: 10) {
            PixgramLogo()
            Text("Pixgram")
                .font(.custom("Snell Roundhand", size: 31))
                .fontWeight(.bold)
        }
    }
}

struct PixgramLogo: View {
    var body: some View {
        HStack(spacing: 2) {
            VStack(spacing: 2) {
                RoundedRectangle(cornerRadius: 3)
                    .fill(Brand.coral)
                    .frame(width: 12, height: 14)
                RoundedRectangle(cornerRadius: 3)
                    .fill(Brand.coral)
                    .frame(width: 12, height: 10)
            }
            VStack(spacing: 2) {
                RoundedRectangle(cornerRadius: 5)
                    .fill(Brand.coral)
                    .frame(width: 12, height: 14)
                Circle()
                    .fill(Brand.coral)
                    .frame(width: 10, height: 10)
            }
        }
    }
}

struct AvatarView: View {
    let photo: String
    let size: CGFloat

    var body: some View {
        Image(photo)
            .resizable()
            .scaledToFill()
            .frame(width: size, height: size)
            .clipShape(Circle())
    }
}

struct StoriesRow: View {
    @EnvironmentObject var store: AppStore

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 14) {
                YourStoryBubble()
                ForEach(store.users) { user in
                    StoryBubble(user: user)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 8)
        }
    }
}

struct YourStoryBubble: View {
    @EnvironmentObject var store: AppStore

    var body: some View {
        Button {
            store.selectTab(.create)
        } label: {
            VStack(spacing: 5) {
                ZStack(alignment: .bottomTrailing) {
                    AvatarView(photo: "you", size: 64)
                        .padding(5)
                    Image(systemName: "plus")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundColor(.white)
                        .frame(width: 20, height: 20)
                        .background(Brand.violet)
                        .clipShape(Circle())
                        .padding(2)
                        .background(Color(.systemBackground))
                        .clipShape(Circle())
                }
                Text("Your story")
                    .font(.caption)
            }
        }
        .buttonStyle(.plain)
    }
}

struct StoryBubble: View {
    @EnvironmentObject var store: AppStore
    let user: User

    var body: some View {
        Button {
            store.openStory(user.id)
        } label: {
            VStack(spacing: 5) {
                AvatarView(photo: store.avatar(user.id), size: 64)
                    .padding(5)
                    .overlay {
                        if store.seenStories.contains(user.id) {
                            Circle().stroke(Color(.systemGray4), lineWidth: 1.5)
                        } else {
                            Circle().stroke(Brand.story, lineWidth: 2.5)
                        }
                    }
                Text(user.id)
                    .font(.caption)
                    .lineLimit(1)
            }
            .frame(width: 76)
        }
        .buttonStyle(.plain)
    }
}

struct PostCard: View {
    @EnvironmentObject var store: AppStore
    @State private var expanded = false
    let post: Post

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Image(post.image)
                .resizable()
                .scaledToFill()
                .aspectRatio(1, contentMode: .fill)
                .clipped()
            actions
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    AvatarView(photo: store.avatar(post.likedBy), size: 18)
                    likeSummary
                }
                caption
            }
            .font(.system(size: 14.5))
            .padding(.horizontal, 14)
            .padding(.bottom, 18)
        }
    }

    private var header: some View {
        HStack(spacing: 10) {
            AvatarView(photo: store.avatar(post.author), size: 34)
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 4) {
                    Text(post.author)
                        .font(.system(size: 14.5, weight: .semibold))
                    if store.users.first(where: { $0.id == post.author })?.verified ?? false {
                        Image(systemName: "checkmark.seal.fill")
                            .font(.system(size: 12))
                            .foregroundColor(Brand.violet)
                    }
                }
                Text(post.place)
                    .font(.system(size: 12.5))
                    .foregroundColor(.secondary)
            }
            Spacer()
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
    }

    private var actions: some View {
        HStack(spacing: 18) {
            Button {
                store.toggleLike(post.id)
            } label: {
                Image(systemName: store.isLiked(post.id) ? "heart.fill" : "heart")
                    .foregroundColor(store.isLiked(post.id) ? .red : .primary)
            }
            .accessibilityLabel(store.isLiked(post.id) ? "Unlike" : "Like")
            Button {
                expanded.toggle()
            } label: {
                Image(systemName: "bubble.right")
            }
            .accessibilityLabel("Show full caption")
            Button {
                store.openStory(post.author)
            } label: {
                Image(systemName: "paperplane")
            }
            .accessibilityLabel("Open story")
            Spacer()
            Button {
                store.toggleBookmark(post.id)
            } label: {
                Image(systemName: store.isBookmarked(post.id) ? "bookmark.fill" : "bookmark")
            }
            .accessibilityLabel(store.isBookmarked(post.id) ? "Remove from saved" : "Save")
        }
        .font(.system(size: 22))
        .buttonStyle(.plain)
        .foregroundColor(.primary)
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }

    private var likeSummary: some View {
        let count = post.likes + (store.isLiked(post.id) ? 1 : 0)
        return Text("Liked by ")
            + Text(post.likedBy).fontWeight(.semibold)
            + Text(" and ")
            + Text("\(count.formatted()) others").fontWeight(.semibold)
    }

    private var caption: some View {
        (Text(post.author).fontWeight(.semibold) + Text(" \(post.caption)"))
            .lineLimit(expanded ? nil : 2)
            .onTapGesture {
                expanded.toggle()
            }
    }
}

struct DraftCard: View {
    let caption: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                AvatarView(photo: "you", size: 34)
                Text("you")
                    .font(.system(size: 14.5, weight: .semibold))
                Text("Just now")
                    .font(.system(size: 12.5))
                    .foregroundColor(.secondary)
            }
            .padding(.horizontal, 12)
            Image("forest")
                .resizable()
                .scaledToFill()
                .frame(height: 240)
                .clipped()
            Text(caption)
                .font(.system(size: 14.5))
                .padding(.horizontal, 14)
        }
        .padding(.vertical, 10)
    }
}
