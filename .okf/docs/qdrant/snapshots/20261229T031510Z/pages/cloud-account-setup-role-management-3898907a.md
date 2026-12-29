<!-- source: https://qdrant.tech/documentation/cloud-account-setup/role-management/ -->

# Role Management

> 💡 You can access this in **Access Management > User & Role Management** *see [this page for details](https://qdrant.tech/documentation/cloud-account-setup/rbac/).*

A **Role** contains a set of **permissions** that define the ability to perform or control specific actions in Qdrant Cloud. Permissions are accessible through the Permissions tab in the Role Details page and offer fine-grained access control, logically grouped for easy identification.

## Built-In Roles

Qdrant Cloud includes some built-in roles for common use-cases. The permissions for these built-in roles cannot be changed.

There are three types:

* The **Base Role** is assigned to all users, and provides the minimum privileges required to access Qdrant Cloud.
* The **Admin Role**  has all available permissions, except for account write permissions.
* The **Owner Role** has all available permissions assigned, including account write permissions. There can only be one Owner per account currently.

![image.png](https://qdrant.tech/documentation/cloud/role-based-access-control/built-in-roles.png)

## Custom Roles

An authorized user can create their own custom roles with specific sets of permissions, giving them more control over who has what access to which resource.

![image.png](https://qdrant.tech/documentation/cloud/role-based-access-control/custom-roles.png)

### Creating a Custom Role

Cloud Console
qcloud CLI

To create a new custom role, click on the **Add** button at the top-right corner of the **Custom Roles** list.

* **Role Name**: Must be unique across roles.
* **Role Description**: Brief description of the role’s purpose.

Once created, the new role will appear under the **Custom Roles** section in the navigation.

![image.png](https://qdrant.tech/documentation/cloud/role-based-access-control/create-custom-role.png)

1. List the available permissions.

   ```
   qcloud iam permission list

   ```
2. Create the role with a name, a description, and the permissions it needs. Pass `--permission` once for each permission. The name is 4 to 64 characters long.

   ```
   qcloud iam role create \
     --name "Backup Manager" \
     --description "Can manage backups" \
     --permission read:clusters \
     --permission read:backups \
     --permission write:backups

   ```

### Editing a Custom Role

Cloud Console
qcloud CLI

To update a specific role’s permissions, select it from the list and click on the **Permissions** tab. Here, you’ll find logically grouped options that are easy to identify and edit as needed. Once you’ve made your changes, save them to apply the updated permissions to the role.

![image.png](https://qdrant.tech/documentation/cloud/role-based-access-control/update-permission.png)

Only custom roles can be changed.

1. Find the ID of the role.

   ```
   qcloud iam role list

   ```
2. Add permissions to the role. Pass `--permission` once for each permission.

   ```
   qcloud iam role assign-permission <ROLE_ID> \
     --permission read:clusters \
     --permission read:backups

   ```
3. Remove a permission from the role. A role must keep at least one permission.

   ```
   qcloud iam role remove-permission <ROLE_ID> --permission write:backups

   ```

### Renaming, Deleting and Duplicating a Custom Role

Cloud Console
qcloud CLI

Each custom role can be renamed, duplicated or deleted via the action buttons located to the right of the role title bar.

* **Rename**: Opens a dialog allowing users to update both the role name and description.
* **Delete**: Triggers a confirmation prompt to confirm the deletion. Once confirmed, this action is irreversible. Any users assigned to the deleted role will automatically be unassigned from it.
* **Duplicate:** Opens a dialog asking for a confirmation and also allowing users to view the list of permissions that will be assigned to the duplicated role

![image.png](https://qdrant.tech/documentation/cloud/role-based-access-control/role-actions.png)

1. Find the ID of the role.

   ```
   qcloud iam role list

   ```
2. Do one of the following.

   * To rename the role, or change its description:

     ```
     qcloud iam role update <ROLE_ID> \
       --name "Backup Operator" \
       --description "Can run and restore backups"

     ```
   * To delete the role:

     ```
     qcloud iam role delete <ROLE_ID>

     ```

     Deleting a role is irreversible. The command asks for confirmation. Use the `--force` flag to skip it.
   * To copy the role, read its permissions, and then create a new role with the same permissions as in [Creating a Custom Role](#creating-a-custom-role). The CLI has no command that duplicates a role.

     ```
     qcloud iam role describe <ROLE_ID>

     ```
